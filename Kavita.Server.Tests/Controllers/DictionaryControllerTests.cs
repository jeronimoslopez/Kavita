using System.Reflection;
using System.Security.Claims;
using Kavita.API.Database;
using Kavita.API.Services;
using Kavita.API.Store;
using Kavita.Common;
using Kavita.Models.Constants;
using Kavita.Models.DTOs.Dictionary;
using Kavita.Server.Attributes;
using Kavita.Server.Controllers;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using NSubstitute;

namespace Kavita.Server.Tests.Controllers;

public class DictionaryControllerTests
{
    private const int UserId = 7;
    private readonly IDictionaryService _service = Substitute.For<IDictionaryService>();
    private readonly IUnitOfWork _unitOfWork = Substitute.For<IUnitOfWork>();

    private DictionaryController CreateController(bool isAdmin = false)
    {
        var userContext = Substitute.For<IUserContext>();
        userContext.GetUserIdOrThrow().Returns(UserId);
        userContext.GetUsername().Returns("reader");
        var services = new ServiceCollection().AddSingleton(userContext).BuildServiceProvider();

        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, UserId.ToString()) };
        if (isAdmin) claims.Add(new Claim(ClaimTypes.Role, PolicyConstants.AdminRole));

        return new DictionaryController(_service, _unitOfWork)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    RequestServices = services,
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test")),
                },
            },
        };
    }

    [Theory]
    [InlineData(nameof(DictionaryController.AnalyzeSeries))]
    [InlineData(nameof(DictionaryController.RemoveSeries))]
    [InlineData(nameof(DictionaryController.GetPendingAnalysis))]
    [InlineData(nameof(DictionaryController.StoreAnalysis))]
    public void RunnerAndSeriesEndpoints_AreAdminOnly(string action)
    {
        var method = typeof(DictionaryController).GetMethod(action)!;
        Assert.Contains(method.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyGroups.AdminPolicy);
    }

    [Theory]
    [InlineData(nameof(DictionaryController.GetEpubPage))]
    [InlineData(nameof(DictionaryController.PrioritizeChapter))]
    public void ReaderEndpoints_CheckChapterAccess(string action)
    {
        var method = typeof(DictionaryController).GetMethod(action)!;
        Assert.NotNull(method.GetCustomAttribute<ChapterAccessAttribute>());
    }

    [Fact]
    public void ClearReadingChoice_ChecksSeriesAccess()
    {
        var method = typeof(DictionaryController).GetMethod(nameof(DictionaryController.ClearReadingChoice))!;
        Assert.NotNull(method.GetCustomAttribute<SeriesAccessAttribute>());
        Assert.NotNull(method.GetCustomAttribute<HttpDeleteAttribute>());
    }

    [Fact]
    public async Task GetEpubPage_AsksForTheRequestingUsersPage()
    {
        var page = new EpubPageTokensDto();
        _service.GetEpubPageAsync(UserId, 3, 1, Arg.Any<CancellationToken>()).Returns(page);

        var result = await CreateController().GetEpubPage(3, 1);

        Assert.Same(page, Assert.IsType<OkObjectResult>(result.Result).Value);
    }

    [Fact]
    public async Task SaveReadingChoice_IsNotFoundWithoutSeriesAccess_AndNeverReachesTheService()
    {
        _unitOfWork.UserRepository.HasAccessToSeries(UserId, 5, Arg.Any<CancellationToken>()).Returns(false);

        var result = await CreateController().SaveReadingChoice(new ReadingChoiceDto(5, 90, "またたく"));

        Assert.IsType<NotFoundResult>(result);
        await _service.DidNotReceiveWithAnyArgs().SaveReadingChoiceAsync(default, default!, default);
    }

    [Fact]
    public async Task SaveReadingChoice_SavesForTheUserAndIsBadRequestForAReadingNoGroupHas()
    {
        _unitOfWork.UserRepository.HasAccessToSeries(UserId, 5, Arg.Any<CancellationToken>()).Returns(true);
        var good = new ReadingChoiceDto(5, 90, "またたく");
        var bad = new ReadingChoiceDto(5, 90, "まじまじ");
        _service.SaveReadingChoiceAsync(UserId, bad, Arg.Any<CancellationToken>())
            .Returns(_ => throw new KavitaException("まじまじ isn't a reading of one of 瞬く's groups"));

        Assert.IsType<OkResult>(await CreateController().SaveReadingChoice(good));
        Assert.IsType<BadRequestObjectResult>(await CreateController().SaveReadingChoice(bad));
        await _service.Received(1).SaveReadingChoiceAsync(UserId, good, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ReadingChoice_AdminSkipsTheAccessQuery_AndClearingGoesToTheService()
    {
        Assert.IsType<OkResult>(await CreateController(isAdmin: true).SaveReadingChoice(new ReadingChoiceDto(5, 90, "またたく")));
        Assert.IsType<OkResult>(await CreateController().ClearReadingChoice(5, 90));

        await _unitOfWork.UserRepository.DidNotReceiveWithAnyArgs().HasAccessToSeries(default, default(int), default);
        await _service.Received(1).ClearReadingChoiceAsync(UserId, 5, 90, Arg.Any<CancellationToken>());
    }

    [Fact]
    public void ReadingChoiceBody_ReadsInCamelCase()
    {
        var dto = System.Text.Json.JsonSerializer.Deserialize<ReadingChoiceDto>("""{"seriesId": 5, "wordId": 90, "reading": "またたく"}""", Web);

        Assert.Equal(new ReadingChoiceDto(5, 90, "またたく"), dto);
    }

    [Fact]
    public void LookupResult_WritesEveryReadingsFieldWithNulls()
    {
        var result = new DictionaryLookupResultDto { Word = new DictionaryWordDto(1, "気", "気", "名詞", false, "き", "き", ["き"], 4) };

        using var json = System.Text.Json.JsonDocument.Parse(System.Text.Json.JsonSerializer.Serialize(result, Web));

        Assert.Equal("""{"level":"certain","source":"dictionary","shown":null,"pick":null,"bookOnly":false,"groups":[]}""",
            json.RootElement.GetProperty("readings").GetRawText());
    }

    [Fact]
    public async Task GetEpubPage_AnswersNoContentWhenThePageIsNotTokenized()
    {
        _service.GetEpubPageAsync(UserId, 3, 1, Arg.Any<CancellationToken>()).Returns((EpubPageTokensDto?) null);

        var result = await CreateController().GetEpubPage(3, 1);

        Assert.IsType<NoContentResult>(result.Result);
    }

    [Fact]
    public async Task Lookup_IsNotFoundWithoutChapterAccess_AndNeverReachesTheService()
    {
        _unitOfWork.UserRepository.HasAccessToChapter(UserId, 3, Arg.Any<CancellationToken>()).Returns(false);

        var result = await CreateController().Lookup(new DictionaryLookupRequestDto(3, 0, 0, 0, null));

        Assert.IsType<NotFoundResult>(result.Result);
        await _service.DidNotReceiveWithAnyArgs().LookupAsync(default, default!, default);
    }

    [Fact]
    public async Task Lookup_AnswersNoContentWhenNothingIsAtTheOffset()
    {
        _unitOfWork.UserRepository.HasAccessToChapter(UserId, 3, Arg.Any<CancellationToken>()).Returns(true);
        _service.LookupAsync(Arg.Any<int>(), Arg.Any<DictionaryLookupRequestDto>(), Arg.Any<CancellationToken>())
            .Returns((DictionaryLookupResultDto?) null);

        var result = await CreateController().Lookup(new DictionaryLookupRequestDto(3, 0, 0, 99, null));

        Assert.IsType<NoContentResult>(result.Result);
    }

    [Fact]
    public async Task Lookup_LetsAnAdminThroughWithoutTheAccessQuery()
    {
        var found = new DictionaryLookupResultDto();
        _service.LookupAsync(Arg.Any<int>(), Arg.Any<DictionaryLookupRequestDto>(), Arg.Any<CancellationToken>()).Returns(found);

        var result = await CreateController(isAdmin: true).Lookup(new DictionaryLookupRequestDto(3, 0, 0, 0, null));

        Assert.Same(found, Assert.IsType<OkObjectResult>(result.Result).Value);
        await _unitOfWork.UserRepository.DidNotReceiveWithAnyArgs().HasAccessToChapter(default, default, default);
    }

    /// <summary>
    /// ASP.NET reads request bodies and writes answers with the web defaults, camelCase and case-insensitive
    /// </summary>
    private static readonly System.Text.Json.JsonSerializerOptions Web = new(System.Text.Json.JsonSerializerDefaults.Web);

    [Theory]
    [InlineData("""{"chapterId": 3, "page": 1, "block": 2, "s": 4, "sub": null}""", null)]
    [InlineData("""{"chapterId": 3, "page": 1, "block": 2, "s": 4}""", null)]
    [InlineData("""{"chapterId": 3, "page": 1, "block": 2, "s": 4, "sub": null, "phrase": null}""", null)]
    [InlineData("""{"chapterId": 3, "page": 1, "block": 2, "s": 4, "sub": null, "phrase": 1}""", 1)]
    public void LookupRequest_ReadsWithOrWithoutAPhrase(string json, int? phrase)
    {
        var request = System.Text.Json.JsonSerializer.Deserialize<DictionaryLookupRequestDto>(json, Web)!;

        Assert.Equal(new DictionaryLookupRequestDto(3, 1, 2, 4, null, phrase), request);
    }

    [Fact]
    public void LookupResult_WritesPartOfInCamelCase()
    {
        var result = new DictionaryLookupResultDto
        {
            Word = new DictionaryWordDto(1, "気", "気", "名詞", false, "き", "き", ["き"], 4),
            PartOf = [new DictionaryPhraseDto(0, 0, 3, "ki ga suru", "kigasuru", "to have a feeling that")],
        };

        using var json = System.Text.Json.JsonDocument.Parse(System.Text.Json.JsonSerializer.Serialize(result, Web));

        Assert.Equal("""[{"index":0,"s":0,"e":3,"lemma":"ki ga suru","reading":"kigasuru","gloss":"to have a feeling that"}]""",
            json.RootElement.GetProperty("partOf").GetRawText());
    }

    [Theory]
    [InlineData(null, 4)]
    [InlineData(0, 1)]
    [InlineData(50, 20)]
    public async Task GetPendingAnalysis_DefaultsAndCapsTheLimit(int? limit, int expected)
    {
        _service.GetPendingAnalysisAsync(Arg.Any<int>(), Arg.Any<int>(), Arg.Any<CancellationToken>())
            .Returns(new List<AnalysisPassageDto>());

        var result = await CreateController(isAdmin: true).GetPendingAnalysis(limit, 10);

        Assert.IsType<NoContentResult>(result.Result);
        await _service.Received(1).GetPendingAnalysisAsync(expected, 10, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task StoreAnalysis_IsBadRequestWhenTheServiceRefusesTheBody()
    {
        _service.StoreAnalysisAsync(Arg.Any<AnalysisStoreRequestDto>(), Arg.Any<CancellationToken>())
            .Returns<AnalysisStoreResultDto>(_ => throw new KavitaException("generator is required"));

        var result = await CreateController(isAdmin: true).StoreAnalysis(new AnalysisStoreRequestDto());

        Assert.Equal("generator is required", Assert.IsType<BadRequestObjectResult>(result.Result).Value);
    }

    private static readonly WordReportRequestDto ReportRequest = new(3, 1, 2, 4, null, WordReportKind.Reading, null, "またたく", 0);

    private static WordReportDto Report(long id) => new(id, WordReportDto.KavitaApp, DateTime.UtcNow, "reader",
        WordReportKind.Reading, null, null, WordReportStatus.Open, null, new WordReportWhereDto(5, 3, 1, 2, 4, null),
        new WordReportTextDto("星が瞬く", 2, 4), new WordReportTokenDto("瞬く", "瞬く", "動詞", null, false, false),
        new WordReportAnswerDto([], null, ReadingSource.Dictionary, ReadingLevel.Certain), 0, "sidecar=1");

    [Fact]
    public void UpdateReport_IsAdminOnly_AndTheOtherReportEndpointsAreNot()
    {
        var update = typeof(DictionaryController).GetMethod(nameof(DictionaryController.UpdateReport))!;
        Assert.Contains(update.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyGroups.AdminPolicy);
        Assert.NotNull(update.GetCustomAttribute<HttpPatchAttribute>());

        foreach (var action in new[] { nameof(DictionaryController.CreateReport), nameof(DictionaryController.GetReports),
                     nameof(DictionaryController.DeleteReport) })
        {
            Assert.Empty(typeof(DictionaryController).GetMethod(action)!.GetCustomAttributes<AuthorizeAttribute>());
        }
    }

    [Fact]
    public async Task CreateReport_IsNotFoundWithoutChapterAccess_AndNeverReachesTheService()
    {
        _unitOfWork.UserRepository.HasAccessToChapter(UserId, 3, Arg.Any<CancellationToken>()).Returns(false);

        var result = await CreateController().CreateReport(ReportRequest);

        Assert.IsType<NotFoundResult>(result.Result);
        await _service.DidNotReceiveWithAnyArgs().CreateReportAsync(default, default!, default!, default);
    }

    [Fact]
    public async Task CreateReport_StoresUnderTheUsersNameAndAnswersBadRequestOrNotFound()
    {
        _unitOfWork.UserRepository.HasAccessToChapter(UserId, 3, Arg.Any<CancellationToken>()).Returns(true);
        var stored = Report(1);
        _service.CreateReportAsync(UserId, "reader", ReportRequest, Arg.Any<CancellationToken>()).Returns(stored);
        var badKind = ReportRequest with { Kind = "typo" };
        _service.CreateReportAsync(UserId, "reader", badKind, Arg.Any<CancellationToken>())
            .Returns<WordReportDto?>(_ => throw new KavitaException("kind must be one of reading, split, definition, order, other"));
        var nothingThere = ReportRequest with { S = 99 };
        _service.CreateReportAsync(UserId, "reader", nothingThere, Arg.Any<CancellationToken>()).Returns((WordReportDto?) null);

        Assert.Same(stored, Assert.IsType<OkObjectResult>((await CreateController().CreateReport(ReportRequest)).Result).Value);
        Assert.IsType<BadRequestObjectResult>((await CreateController().CreateReport(badKind)).Result);
        Assert.IsType<NotFoundResult>((await CreateController().CreateReport(nothingThere)).Result);
    }

    [Fact]
    public async Task GetReports_GivesAUserTheirOwnAndAnAdminEveryones()
    {
        _service.GetReportsAsync(Arg.Any<int?>(), Arg.Any<string?>(), Arg.Any<CancellationToken>()).Returns([Report(1)]);

        Assert.IsType<OkObjectResult>((await CreateController().GetReports(WordReportStatus.Open)).Result);
        Assert.IsType<OkObjectResult>((await CreateController(isAdmin: true).GetReports()).Result);

        await _service.Received(1).GetReportsAsync(UserId, WordReportStatus.Open, Arg.Any<CancellationToken>());
        await _service.Received(1).GetReportsAsync(null, null, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task UpdateReport_AnswersTheReportOrNotFoundOrBadRequest()
    {
        var update = new WordReportUpdateDto(WordReportStatus.Fixed, new WordReportResolutionInputDto("Fixed", "abc", "2"));
        var stored = Report(4);
        _service.UpdateReportAsync(4, update, Arg.Any<CancellationToken>()).Returns(stored);
        _service.UpdateReportAsync(5, update, Arg.Any<CancellationToken>()).Returns((WordReportDto?) null);
        var bad = update with { Status = "done" };
        _service.UpdateReportAsync(4, bad, Arg.Any<CancellationToken>())
            .Returns<WordReportDto?>(_ => throw new KavitaException("status must be one of open, proposed, fixed, wontfix"));

        Assert.Same(stored, Assert.IsType<OkObjectResult>((await CreateController(isAdmin: true).UpdateReport(4, update)).Result).Value);
        Assert.IsType<NotFoundResult>((await CreateController(isAdmin: true).UpdateReport(5, update)).Result);
        Assert.IsType<BadRequestObjectResult>((await CreateController(isAdmin: true).UpdateReport(4, bad)).Result);
    }

    [Fact]
    public async Task DeleteReport_TellsTheServiceWhetherTheUserIsAnAdmin()
    {
        _service.DeleteReportAsync(UserId, false, 1, Arg.Any<CancellationToken>()).Returns(true);
        _service.DeleteReportAsync(UserId, false, 2, Arg.Any<CancellationToken>()).Returns(false);
        _service.DeleteReportAsync(UserId, true, 2, Arg.Any<CancellationToken>()).Returns(true);
        _service.DeleteReportAsync(UserId, false, 3, Arg.Any<CancellationToken>())
            .Returns<bool>(_ => throw new KavitaException("Only an open report can be withdrawn"));

        Assert.IsType<OkResult>(await CreateController().DeleteReport(1));
        Assert.IsType<NotFoundResult>(await CreateController().DeleteReport(2));
        Assert.IsType<OkResult>(await CreateController(isAdmin: true).DeleteReport(2));
        Assert.IsType<BadRequestObjectResult>(await CreateController().DeleteReport(3));
    }

    [Fact]
    public async Task Reports_AreUnavailableWhileTheStoreIsUpgraded()
    {
        _service.CreateReportAsync(Arg.Any<int>(), Arg.Any<string>(), Arg.Any<WordReportRequestDto>(), Arg.Any<CancellationToken>())
            .Returns<WordReportDto?>(_ => throw new ReadingStoreNotReadyException());
        _service.GetReportsAsync(Arg.Any<int?>(), Arg.Any<string?>(), Arg.Any<CancellationToken>())
            .Returns<IList<WordReportDto>>(_ => throw new ReadingStoreNotReadyException());
        _service.UpdateReportAsync(Arg.Any<long>(), Arg.Any<WordReportUpdateDto>(), Arg.Any<CancellationToken>())
            .Returns<WordReportDto?>(_ => throw new ReadingStoreNotReadyException());
        _service.DeleteReportAsync(Arg.Any<int>(), Arg.Any<bool>(), Arg.Any<long>(), Arg.Any<CancellationToken>())
            .Returns<bool>(_ => throw new ReadingStoreNotReadyException());

        var admin = CreateController(isAdmin: true);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable,
            Assert.IsType<ObjectResult>((await admin.CreateReport(ReportRequest)).Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>((await admin.GetReports()).Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable,
            Assert.IsType<ObjectResult>((await admin.UpdateReport(1, new WordReportUpdateDto(WordReportStatus.Fixed, null))).Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>(await admin.DeleteReport(1)).StatusCode);
    }

    [Fact]
    public void CheckAndPrioritize_AreAdminOnly_AndNewsSeenAndFixedAreNot()
    {
        foreach (var action in new[] { nameof(DictionaryController.CheckReport), nameof(DictionaryController.PrioritizeReport) })
        {
            var method = typeof(DictionaryController).GetMethod(action)!;
            Assert.Contains(method.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyGroups.AdminPolicy);
            Assert.NotNull(method.GetCustomAttribute<HttpPostAttribute>());
        }

        foreach (var action in new[] { nameof(DictionaryController.GetReportNews), nameof(DictionaryController.MarkReportsSeen),
                     nameof(DictionaryController.GetFixedReports) })
        {
            Assert.Empty(typeof(DictionaryController).GetMethod(action)!.GetCustomAttributes<AuthorizeAttribute>());
        }
    }

    private static readonly WordReportAnswerDto CheckedAnswer =
        new([new WordReportGroupDto(["またたく"], true, 8110, "to twinkle")], "またたく", ReadingSource.Dictionary, ReadingLevel.Guess);

    [Fact]
    public async Task CheckReport_AnswersTheCheckOrNotFoundWithTheReason()
    {
        var check = new WordReportCheckDto(true, "sidecar=2", CheckedAnswer, true);
        var gone = new WordReportGoneDto(WordReportGoneReason.Chapter, "The report's chapter has no EPUB file any more");
        _service.CheckReportAsync(1, true, Arg.Any<CancellationToken>()).Returns(new WordReportCheckOutcome(check, null));
        _service.CheckReportAsync(2, false, Arg.Any<CancellationToken>()).Returns(new WordReportCheckOutcome(null, gone));
        _service.CheckReportAsync(3, false, Arg.Any<CancellationToken>()).Returns((WordReportCheckOutcome?) null);

        var admin = CreateController(isAdmin: true);
        Assert.Same(check, Assert.IsType<OkObjectResult>((await admin.CheckReport(1, sameVersion: true)).Result).Value);
        Assert.Same(gone, Assert.IsType<NotFoundObjectResult>((await admin.CheckReport(2)).Result).Value);
        Assert.Equal(WordReportGoneReason.Report,
            Assert.IsType<WordReportGoneDto>(Assert.IsType<NotFoundObjectResult>((await admin.CheckReport(3)).Result).Value).Reason);
    }

    [Fact]
    public async Task PrioritizeReport_AnswersWhetherThePageIsQueuedOrNotFoundWithTheReason()
    {
        var notQueued = new WordReportPrioritizeDto(false, "done");
        var gone = new WordReportGoneDto(WordReportGoneReason.Chapter, "The report's chapter has no EPUB file any more");
        _service.PrioritizeReportAsync(1, Arg.Any<CancellationToken>()).Returns(new WordReportPrioritizeOutcome(notQueued, null));
        _service.PrioritizeReportAsync(2, Arg.Any<CancellationToken>()).Returns(new WordReportPrioritizeOutcome(null, gone));
        _service.PrioritizeReportAsync(3, Arg.Any<CancellationToken>()).Returns((WordReportPrioritizeOutcome?) null);

        var admin = CreateController(isAdmin: true);
        Assert.Same(notQueued, Assert.IsType<OkObjectResult>((await admin.PrioritizeReport(1)).Result).Value);
        Assert.Same(gone, Assert.IsType<NotFoundObjectResult>((await admin.PrioritizeReport(2)).Result).Value);
        Assert.Equal(WordReportGoneReason.Report,
            Assert.IsType<WordReportGoneDto>(Assert.IsType<NotFoundObjectResult>((await admin.PrioritizeReport(3)).Result).Value).Reason);
    }

    [Fact]
    public async Task NewsSeenAndFixed_AreTheCallersOwn()
    {
        _service.GetReportNewsAsync(UserId, Arg.Any<CancellationToken>()).Returns(new WordReportNewsDto(1, 2));
        IList<WordReportFixedDto> fixedList =
            [new WordReportFixedDto(4, "family", WordReportKind.Reading, "瞬く", "瞬く", "Fixed", "sidecar=2", DateTime.UtcNow)];
        _service.GetFixedReportsAsync(UserId, Arg.Any<CancellationToken>()).Returns(fixedList);

        var controller = CreateController();
        Assert.Equal(new WordReportNewsDto(1, 2), Assert.IsType<OkObjectResult>((await controller.GetReportNews()).Result).Value);
        Assert.IsType<OkResult>(await controller.MarkReportsSeen());
        Assert.Same(fixedList, Assert.IsType<OkObjectResult>((await controller.GetFixedReports()).Result).Value);
        await _service.Received(1).MarkReportsSeenAsync(UserId, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task CheckPrioritizeNewsSeenAndFixed_AreUnavailableWhileTheStoreIsUpgraded()
    {
        _service.CheckReportAsync(Arg.Any<long>(), Arg.Any<bool>(), Arg.Any<CancellationToken>())
            .Returns<WordReportCheckOutcome?>(_ => throw new ReadingStoreNotReadyException());
        _service.PrioritizeReportAsync(Arg.Any<long>(), Arg.Any<CancellationToken>())
            .Returns<WordReportPrioritizeOutcome?>(_ => throw new ReadingStoreNotReadyException());
        _service.GetReportNewsAsync(Arg.Any<int>(), Arg.Any<CancellationToken>())
            .Returns<WordReportNewsDto>(_ => throw new ReadingStoreNotReadyException());
        _service.MarkReportsSeenAsync(Arg.Any<int>(), Arg.Any<CancellationToken>())
            .Returns(_ => throw new ReadingStoreNotReadyException());
        _service.GetFixedReportsAsync(Arg.Any<int>(), Arg.Any<CancellationToken>())
            .Returns<IList<WordReportFixedDto>>(_ => throw new ReadingStoreNotReadyException());

        var admin = CreateController(isAdmin: true);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>((await admin.CheckReport(1)).Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>((await admin.PrioritizeReport(1)).Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>((await admin.GetReportNews()).Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>(await admin.MarkReportsSeen()).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>((await admin.GetFixedReports()).Result).StatusCode);
    }

    [Fact]
    public void ReportBodies_ReadInCamelCase()
    {
        var request = System.Text.Json.JsonSerializer.Deserialize<WordReportRequestDto>("""
            {"chapterId": 3, "page": 1, "block": 2, "s": 4, "sub": null, "kind": "reading", "note": null, "expected": "またたく", "shown": 0}
            """, Web);
        var update = System.Text.Json.JsonSerializer.Deserialize<WordReportUpdateDto>("""
            {"status": "fixed", "resolution": {"note": "Fixed", "ref": "abc", "version": "2"}}
            """, Web);

        Assert.Equal(ReportRequest, request);
        Assert.Equal(new WordReportUpdateDto(WordReportStatus.Fixed, new WordReportResolutionInputDto("Fixed", "abc", "2")), update);
    }

    [Fact]
    public async Task WhileTheStoreIsUpgraded_ReaderCallsSucceedQuietlyAndRunnerWritesAreUnavailable()
    {
        _service.PrioritizeChapterAsync(3, Arg.Any<CancellationToken>()).Returns(_ => throw new ReadingStoreNotReadyException());
        _service.GetPendingAnalysisAsync(Arg.Any<int>(), Arg.Any<int>(), Arg.Any<CancellationToken>())
            .Returns<IList<AnalysisPassageDto>>(_ => throw new ReadingStoreNotReadyException());
        _service.StoreAnalysisAsync(Arg.Any<AnalysisStoreRequestDto>(), Arg.Any<CancellationToken>())
            .Returns<AnalysisStoreResultDto>(_ => throw new ReadingStoreNotReadyException());

        Assert.IsType<OkResult>(await CreateController().PrioritizeChapter(3));
        Assert.IsType<NoContentResult>((await CreateController(isAdmin: true).GetPendingAnalysis(null)).Result);
        var stored = await CreateController(isAdmin: true).StoreAnalysis(new AnalysisStoreRequestDto());
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>(stored.Result).StatusCode);
    }
}
