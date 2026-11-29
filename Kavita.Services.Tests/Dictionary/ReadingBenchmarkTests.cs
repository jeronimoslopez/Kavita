using System.Diagnostics;
using System.Globalization;
using System.IO.Compression;
using System.IO.Abstractions.TestingHelpers;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Unicode;
using Flurl.Http.Testing;
using HtmlAgilityPack;
using Kavita.API.Database;
using Kavita.API.Services;
using Kavita.API.Services.Plus;
using Kavita.API.Services.Reading;
using Kavita.API.Services.SignalR;
using Kavita.Database.Tests;
using Kavita.Models.Builders;
using Kavita.Models.DTOs.Dictionary;
using Kavita.Models.Entities;
using Kavita.Models.Entities.Enums;
using Kavita.Services.Builders;
using Kavita.Services.Dictionary;
using Kavita.Services.Reading;
using Kavita.Services.Scanner;
using Kavita.Services.Tests.Helpers;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using NSubstitute;
using Xunit.Abstractions;

namespace Kavita.Services.Tests.Dictionary;

/// <summary>
/// A test that runs only when <see cref="ReadingBenchmarkTests.DirVariable"/> names the reading benchmark's directory
/// </summary>
public sealed class ReadingBenchmarkFactAttribute : FactAttribute
{
    public ReadingBenchmarkFactAttribute()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(ReadingBenchmarkTests.DirVariable)))
            Skip = $"Set {ReadingBenchmarkTests.DirVariable} to the reading benchmark's directory to run it";
    }
}

/// <summary>
/// Scores the reading the popup opens on against the furigana printed in the books, over the reading benchmark's
/// corpus, which shimen's host/reports/benchmark/export_corpus.py exports from Kavita
/// </summary>
/// <remarks>
/// <para>
/// Each corpus page goes through <see cref="TokenizeService.ProcessUnitAsync"/> into a real <see cref="ReadingStore"/>,
/// with the real <see cref="TextSidecarClient"/> answered by the sidecar's recorded response for the page (the
/// tokens.jsonl.gz shimen's score.sh writes). Each scored token is then looked up through
/// <see cref="DictionaryService.LookupAsync"/>, the code the lookup endpoint calls. The page source hands the
/// tokenizer each block's text with no furigana, so no ruby span is stored, no reading mark or book word comes of
/// one, and the lookup answers as it would for a book printed without furigana. The furigana is only the answer
/// key: a use is scored when its word has two or more groups and <see cref="MarkedReading"/> reads the token with a
/// reading exactly one group holds, and it's right when that group is the one the lookup opens on.
/// </para>
/// <para>
/// The corpus's pages split into shards, each scored by its own test process with its own databases, which
/// <see cref="ScoresOneShardAgainstTheBooksFurigana"/> does for one shard. <see cref="MergesTheShards"/> then joins
/// their uses and writes the summary. Environment variables set them up. <see cref="DirVariable"/> names the
/// benchmark's directory, which holds corpus/ and results/, and <see cref="TokensVariable"/> the result under
/// results/ whose tokens.jsonl.gz to read. <see cref="ShardVariable"/> gives the shard as i/n, 0/1 when unset,
/// <see cref="OutVariable"/> the directory to write to and <see cref="NameVariable"/> the result's name. The merge reads
/// the shards from the folders under <see cref="ShardsVariable"/>. host/reports/kavita_check.sh WORKTREE benchmark
/// NAME TOKENS in shimen sets them all.
/// </para>
/// </remarks>
[Collection(HangfireStorageCollection.Name)]
public class ReadingBenchmarkTests(ITestOutputHelper outputHelper) : AbstractDbTest(outputHelper), IDisposable
{
    public const string DirVariable = "KAVITA_READING_BENCHMARK";
    public const string TokensVariable = "KAVITA_BENCHMARK_TOKENS";
    public const string OutVariable = "KAVITA_BENCHMARK_OUT";
    public const string NameVariable = "KAVITA_BENCHMARK_NAME";
    public const string ShardVariable = "KAVITA_BENCHMARK_SHARD";
    public const string ShardsVariable = "KAVITA_BENCHMARK_SHARDS_DIR";

    private const string SidecarUrl = "http://text:8000";
    private const string BookPath = "/benchmark/corpus.epub";
    private const int UserId = 1;
    private static readonly DateTime WriteTime = new(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);

    private static readonly JsonSerializerOptions Output = new()
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
    };

    private readonly string _directory = Path.Join(Path.GetTempPath(), "kavita-reading-benchmark", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_directory, true);
        }
        catch (IOException)
        {
            // Best effort, the OS temp folder gets cleaned eventually
        }
        GC.SuppressFinalize(this);
    }

    /// <summary>
    /// One corpus block: its id, its page's blocks share a request, and its furigana
    /// </summary>
    private sealed record CorpusBlock(string Id, int Index, string Text, IReadOnlyList<RubyDto> Ruby);

    /// <summary>
    /// One line of tokens.jsonl.gz, the sidecar's response for a page's blocks
    /// </summary>
    private sealed record TokenizedPage(string Page, IReadOnlyList<string> Blocks, string Response);

    /// <summary>
    /// Hands the tokenizer the page it's on, each block with its text and no furigana
    /// </summary>
    private sealed class WithheldFurigana(int pages) : IEpubPageSource
    {
        public int Page { get; set; } = -1;
        public IReadOnlyList<CorpusBlock> Blocks { get; set; } = [];

        public Task<int> GetEpubPageCountAsync(string epubFilePath, CancellationToken ct = default) => Task.FromResult(pages);

        public Task<IReadOnlyList<EpubTextBlock>?> GetEpubPageBlocksAsync(string epubFilePath, int page,
            CancellationToken ct = default)
        {
            if (page != Page) throw new InvalidOperationException($"The tokenizer asked for page {page} while page {Page} was next");
            var node = HtmlNode.CreateNode("<p></p>");
            return Task.FromResult<IReadOnlyList<EpubTextBlock>?>(
                Blocks.Select(b => new EpubTextBlock(b.Index, node, b.Text)).ToList());
        }
    }

    /// <summary>
    /// Which of <see cref="ReadingResolver.Resolve"/>'s rules decides a lookup with no furigana, choice or hint, the
    /// group that rule opens on, and, for the common-group and voiced-counter rules, the group the next rule would open
    /// on without it
    /// </summary>
    /// <remarks>It follows Resolve's branches. A change to Resolve that this misses shows as a mismatch in the
    /// summary, where the group named here isn't the one the lookup opened on</remarks>
    private static (string Rule, ReadingGroupDto Opens, ReadingGroupDto? Without) Decision(ReadingInputs inputs,
        IReadOnlyList<ReadingGroupDto> groups)
    {
        if (ReadingGroups.AnyHas(groups, inputs.TokenReading))
        {
            var tokenGroup = groups.First(g => g.Readings.Contains(inputs.TokenReading!));
            var frequent = inputs.Blind && !inputs.Bound ? ReadingResolver.FrequencyPick(groups) : null;
            var common = groups.FirstOrDefault(g => g.Common);
            if (frequent != null && !ReferenceEquals(frequent, tokenGroup)) return ("frequency", frequent, null);
            if (frequent == null && inputs.Blind && !inputs.Bound && inputs.OneKanji && common != null && !tokenGroup.Common)
                return ("common", common, tokenGroup);
            return ("tokenizer", tokenGroup, null);
        }
        var fallback = ReadingResolver.FrequencyPick(groups) ?? groups[0];
        if (inputs.Bound && inputs.TokenReading is { } voiced && ReadingResolver.UnvoiceFirst(voiced) is var plain
            && plain != voiced && ReadingGroups.AnyHas(groups, plain))
        {
            return ("voiced", groups.First(g => g.Readings.Contains(plain)), fallback);
        }
        return ("fallback", fallback, null);
    }

    private static string Label(ReadingGroupDto group) => string.Join("/", group.Readings);

    private static IEnumerable<CorpusBlock> ReadCorpus(string corpus)
    {
        foreach (var path in Directory.GetFiles(corpus, "*.jsonl").OrderBy(p => Path.GetFileName(p), StringComparer.Ordinal))
        {
            foreach (var line in File.ReadLines(path))
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                yield return new CorpusBlock(root.GetProperty("id").GetString()!, root.GetProperty("block").GetInt32(),
                    root.GetProperty("text").GetString()!,
                    JsonSerializer.Deserialize<List<RubyDto>>(root.GetProperty("ruby").GetRawText())!);
            }
        }
    }

    /// <summary>
    /// The shard's pages of a gzipped tokens.jsonl, which may hold several gzip members one after another. Page i
    /// belongs to shard i mod <paramref name="shards"/>
    /// </summary>
    private static IEnumerable<TokenizedPage> ReadTokens(string path, int shard = 0, int shards = 1)
    {
        using var reader = new StreamReader(new GZipStream(File.OpenRead(path), CompressionMode.Decompress));
        var index = -1;
        while (reader.ReadLine() is { } line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            if (++index % shards != shard) continue;
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            yield return new TokenizedPage(root.GetProperty("page").GetString()!,
                root.GetProperty("blocks").EnumerateArray().Select(b => b.GetString()!).ToList(),
                root.GetProperty("response").GetRawText());
        }
    }

    private static string Required(string name) =>
        Environment.GetEnvironmentVariable(name) is { Length: > 0 } value
            ? value
            : throw new InvalidOperationException($"{name} must be set with {DirVariable}");

    /// <summary>
    /// One scored use, a line of uses.jsonl
    /// </summary>
    /// <param name="Truth">The group the furigana names</param>
    /// <param name="Opened">The group the lookup opened on</param>
    /// <param name="Rule">The resolver's rule that decided it, from <see cref="Decision"/></param>
    /// <param name="Decided">The group that rule opens on, which is <paramref name="Opened"/> unless the resolver
    /// changed in a way <see cref="Decision"/> doesn't follow</param>
    /// <param name="Without">For the common-group and voiced-counter rules, the group the lookup would open on without
    /// the rule, and null otherwise</param>
    private sealed record UseLine(
        [property: JsonPropertyName("id")] string Id,
        [property: JsonPropertyName("lemma")] string Lemma,
        [property: JsonPropertyName("truth")] string Truth,
        [property: JsonPropertyName("opened")] string Opened,
        [property: JsonPropertyName("blind")] bool Blind,
        [property: JsonPropertyName("bound")] bool Bound,
        [property: JsonPropertyName("rule")] string Rule,
        [property: JsonPropertyName("decided")] string Decided,
        [property: JsonPropertyName("without")] string? Without,
        [property: JsonPropertyName("right")] bool Right);

    /// <summary>
    /// What a shard counted besides its uses, its counts.json
    /// </summary>
    private sealed record ShardCounts(
        [property: JsonPropertyName("blocks")] int Blocks,
        [property: JsonPropertyName("pages")] int Pages,
        [property: JsonPropertyName("unnamed")] int Unnamed,
        [property: JsonPropertyName("ambiguous")] int Ambiguous,
        [property: JsonPropertyName("seconds")] double Seconds,
        [property: JsonPropertyName("seconds_tokenizing")] double SecondsTokenizing,
        [property: JsonPropertyName("seconds_looking_up")] double SecondsLookingUp);

    private static (int Shard, int Shards) ShardOf(string? value)
    {
        if (string.IsNullOrEmpty(value)) return (0, 1);
        var parts = value.Split('/');
        var shard = int.Parse(parts[0], CultureInfo.InvariantCulture);
        var shards = int.Parse(parts[1], CultureInfo.InvariantCulture);
        if (shards < 1 || shard < 0 || shard >= shards) throw new InvalidOperationException($"{ShardVariable}={value} isn't i/n");
        return (shard, shards);
    }

    [ReadingBenchmarkFact]
    public async Task ScoresOneShardAgainstTheBooksFurigana()
    {
        var root = Required(DirVariable);
        var tokensName = Required(TokensVariable);
        var outDir = Required(OutVariable);
        var (shard, shards) = ShardOf(Environment.GetEnvironmentVariable(ShardVariable));
        var tokensPath = Path.Join(root, "results", tokensName, "tokens.jsonl.gz");
        Assert.True(File.Exists(tokensPath), $"No {tokensPath}. Run shimen's score.sh for {tokensName} first");
        var clock = Stopwatch.StartNew();
        var tokenizing = new Stopwatch();
        var lookingUp = new Stopwatch();
        var pageCount = ReadTokens(tokensPath, shard, shards).Count();

        var (unitOfWork, context, _) = await CreateDatabase();
        TokenizeService.ForgetUnusableFiles();
        var fileSystem = new MockFileSystem();
        fileSystem.AddFile(BookPath, new MockFileData("epub") { LastWriteTime = WriteTime });
        var file = new MangaFileBuilder(BookPath, MangaFormat.Epub, pageCount).Build();
        var chapter = new ChapterBuilder("1").WithFile(file).Build();
        chapter.Language = "ja";
        var library = new LibraryBuilder("Books", LibraryType.Book)
            .WithSeries(new SeriesBuilder("Benchmark")
                .WithFormat(MangaFormat.Epub)
                .WithVolume(new VolumeBuilder(Parser.LooseLeafVolume).WithChapter(chapter).Build())
                .Build())
            .Build();
        library.EnableDictionary = true;
        context.Library.Add(library);
        context.ServerSetting.Single(s => s.Key == ServerSettingKey.TextSidecarUrl).Value = SidecarUrl;
        await context.SaveChangesAsync();

        Directory.CreateDirectory(_directory);
        var store = new ReadingStore(new ReadingDatabase(Path.Join(_directory, "reading.db")));
        var pages = new WithheldFurigana(pageCount);
        var tokenizer = new TokenizeService(Substitute.For<ILogger<TokenizeService>>(), unitOfWork, pages,
            new DirectoryService(Substitute.For<ILogger<DirectoryService>>(), fileSystem), store, new TextSidecarClient(),
            Substitute.For<ITokenizeWorkerSignal>(), CreateReaderService(unitOfWork));
        var dictionary = new DictionaryService(Substitute.For<ILogger<DictionaryService>>(), unitOfWork, store, tokenizer,
            Substitute.For<ITokenizeWorkerSignal>(), Substitute.For<IEventHub>());
        await tokenizer.DetectNewFilesAsync();

        Directory.CreateDirectory(outDir);
        int unnamed = 0, ambiguous = 0, blocks = 0;
        using var corpus = ReadCorpus(Path.Join(root, "corpus")).GetEnumerator();
        await using (var usesOut = new StreamWriter(Path.Join(outDir, "uses.jsonl")))
        {
            var page = 0;
            foreach (var tokenized in ReadTokens(tokensPath, shard, shards))
            {
                // tokens.jsonl.gz keeps the corpus's order and may leave out a block it couldn't read
                var found = new List<CorpusBlock>();
                foreach (var id in tokenized.Blocks)
                {
                    while (corpus.MoveNext() && corpus.Current.Id != id) { }
                    Assert.Equal(id, corpus.Current.Id);
                    found.Add(corpus.Current);
                }
                blocks += found.Count;

                var unit = await tokenizer.GetNextUnitAsync();
                Assert.NotNull(unit);
                Assert.Equal(page, unit.Page);
                pages.Page = page;
                pages.Blocks = found;
                tokenizing.Start();
                using (var http = new HttpTest())
                {
                    http.RespondWith(tokenized.Response);
                    var result = await tokenizer.ProcessUnitAsync(unit, SidecarUrl);
                    Assert.Equal(TokenizeUnitOutcome.UnitDone, result.Outcome);
                }
                tokenizing.Stop();

                var stored = (await store.GetUnitAsync(file.Id, page))!;
                var words = await store.GetWordsAsync(
                    stored.Blocks.SelectMany(b => b.Tokens).Select(t => t.W).OfType<long>().ToHashSet());
                var byIndex = found.ToDictionary(b => b.Index);
                foreach (var block in stored.Blocks)
                {
                    // The furigana was withheld, so nothing of it reached the store
                    Assert.Empty(block.Ruby);
                    var source = byIndex[block.Index];
                    foreach (var token in block.Tokens)
                    {
                        if (token.W is not { } wordId || !words.TryGetValue(wordId, out var word)) continue;
                        var groups = ReadingGroups.Of(word);
                        if (groups.Count < 2) continue;
                        var marked = MarkedReading.Of(block.Text, token, source.Ruby, word.Lemma);
                        if (marked == null) continue;
                        var reading = marked.DictionaryReading ?? marked.Reading;
                        var holders = groups.Where(g => g.Readings.Contains(reading)).ToList();
                        if (holders.Count != 1)
                        {
                            if (holders.Count == 0) unnamed++;
                            else ambiguous++;
                            continue;
                        }

                        lookingUp.Start();
                        var answer = await dictionary.LookupAsync(UserId,
                            new DictionaryLookupRequestDto(chapter.Id, page, block.Index, token.S, null));
                        lookingUp.Stop();
                        Assert.NotNull(answer);
                        var opened = answer.Readings.Groups[0];
                        var truth = Label(holders[0]);
                        var right = Label(opened) == truth;

                        var before = ReadingResolver.WordBefore(block, token.S) is { } b ? words.GetValueOrDefault(b) : null;
                        var inputs = ReadingResolver.ForToken(block, token, word, null, null, before);
                        var (rule, opens, without) = Decision(inputs, groups);
                        var line = new UseLine($"{source.Id}:{token.S}-{token.E}", word.Lemma, truth, Label(opened),
                            inputs.Blind, inputs.Bound, rule, Label(opens), without == null ? null : Label(without), right);
                        await usesOut.WriteLineAsync(JsonSerializer.Serialize(line, Output));
                    }
                }
                page++;
            }
        }
        Assert.Null(await tokenizer.GetNextUnitAsync());

        var counts = new ShardCounts(blocks, pageCount, unnamed, ambiguous, Math.Round(clock.Elapsed.TotalSeconds, 1),
            Math.Round(tokenizing.Elapsed.TotalSeconds, 1), Math.Round(lookingUp.Elapsed.TotalSeconds, 1));
        await File.WriteAllTextAsync(Path.Join(outDir, "counts.json"), JsonSerializer.Serialize(counts, Output));
        outputHelper.WriteLine($"Shard {shard} of {shards}: {JsonSerializer.Serialize(counts, Output)}");
    }

    [ReadingBenchmarkFact]
    public async Task MergesTheShards()
    {
        var shardsDir = Required(ShardsVariable);
        var outDir = Required(OutVariable);
        var name = Required(NameVariable);
        var tokensName = Required(TokensVariable);
        var folders = Directory.GetDirectories(shardsDir).Order(StringComparer.Ordinal).ToList();
        Assert.NotEmpty(folders);

        Directory.CreateDirectory(outDir);
        var uses = new List<UseLine>();
        var counts = new List<ShardCounts>();
        await using (var usesOut = new StreamWriter(Path.Join(outDir, "uses.jsonl")))
        {
            foreach (var folder in folders)
            {
                counts.Add(JsonSerializer.Deserialize<ShardCounts>(await File.ReadAllTextAsync(Path.Join(folder, "counts.json")))!);
                foreach (var line in File.ReadLines(Path.Join(folder, "uses.jsonl")))
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    uses.Add(JsonSerializer.Deserialize<UseLine>(line)!);
                    await usesOut.WriteLineAsync(line);
                }
            }
        }

        object Part(int n, int right) => new { uses = n, right, accuracy = n == 0 ? (double?) null : Math.Round((double) right / n, 4) };
        var blind = uses.Where(u => u.Blind).ToList();
        var byWord = uses.GroupBy(u => u.Lemma, StringComparer.Ordinal).ToList();
        var wordsRight = byWord.Count(g => g.Count(u => u.Right) * 2 > g.Count());
        var summary = new
        {
            name,
            app = "kavita",
            tokens = tokensName,
            shards = folders.Count,
            blocks = counts.Sum(c => c.Blocks),
            pages = counts.Sum(c => c.Pages),
            all = Part(uses.Count, uses.Count(u => u.Right)),
            blind = Part(blind.Count, blind.Count(u => u.Right)),
            words = new
            {
                words = byWord.Count,
                right = wordsRight,
                accuracy = byWord.Count == 0 ? (double?) null : Math.Round((double) wordsRight / byWord.Count, 4),
            },
            lemmas = byWord.Count,
            not_scored = new { unnamed = counts.Sum(c => c.Unnamed), ambiguous = counts.Sum(c => c.Ambiguous) },
            // How each of the resolver's rules scored where it decided, and how the group it would open without the
            // rule scores, for the common-group and voiced-counter rules
            rules = uses.GroupBy(u => u.Rule, StringComparer.Ordinal).OrderBy(g => g.Key, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => new
                {
                    uses = g.Count(),
                    right = g.Count(u => u.Right),
                    without_right = g.Count(u => u.Without == null ? u.Right : u.Without == u.Truth),
                    mismatched = g.Count(u => u.Decided != u.Opened),
                }),
            // The slowest shard's time, which is about the run's
            seconds = counts.Max(c => c.Seconds),
            seconds_tokenizing = Math.Round(counts.Sum(c => c.SecondsTokenizing), 1),
            seconds_looking_up = Math.Round(counts.Sum(c => c.SecondsLookingUp), 1),
        };
        var json = JsonSerializer.Serialize(summary, new JsonSerializerOptions(Output) { WriteIndented = true });
        await File.WriteAllTextAsync(Path.Join(outDir, "summary.json"), json);
        outputHelper.WriteLine(json);
    }

    private static ReaderService CreateReaderService(IUnitOfWork unitOfWork)
    {
        return new ReaderService(unitOfWork, Substitute.For<ILogger<ReaderService>>(),
            Substitute.For<IEventHub>(), Substitute.For<IImageService>(),
            new DirectoryService(Substitute.For<ILogger<DirectoryService>>(), new MockFileSystem()),
            Substitute.For<IScrobblingService>(), Substitute.For<IReadingSessionService>(),
            Substitute.For<IClientInfoAccessor>(), Substitute.For<IEntityNamingService>(),
            Substitute.For<ILocalizationService>(), Substitute.For<IBookService>());
    }
}
