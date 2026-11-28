using System;
using System.Collections.Generic;

namespace Kavita.Models.DTOs.Dictionary;
#nullable enable

/// <summary>
/// <c>POST api/dictionary/reports</c>. Names a top-level token or one of its parts the way
/// <see cref="DictionaryLookupRequestDto"/> does. The server looks the spot up again and stores what it finds, so the
/// body carries only the reporter's own input
/// </summary>
/// <param name="Kind">One of <see cref="WordReportKind"/>'s values</param>
/// <param name="Note">Free text, at most <see cref="WordReportLimits.NoteLength"/> characters once trimmed. Empty is
/// stored as null</param>
/// <param name="Expected">The reading the reporter says is right, in hiragana. It has to be a reading of one of the
/// word's groups. Empty is stored as null</param>
/// <param name="Shown">The index of the reading tab that was open, 0 when the popup showed no tabs</param>
public sealed record WordReportRequestDto(int ChapterId, int Page, int Block, int S, int? Sub, string Kind,
    string? Note, string? Expected, int Shown);

/// <summary>
/// <c>PATCH api/dictionary/reports/{id}</c>
/// </summary>
/// <param name="Status">One of <see cref="WordReportStatus"/>'s values</param>
/// <param name="Resolution">What was done about the report, or null to clear it. The server sets its time</param>
public sealed record WordReportUpdateDto(string Status, WordReportResolutionInputDto? Resolution);

/// <param name="Ref">A pointer to the fix, such as a commit or a pull request</param>
/// <param name="Version">The build or tokenizer version the fix ships in</param>
public sealed record WordReportResolutionInputDto(string? Note, string? Ref, string? Version);

/// <summary>
/// A report of a problem with what the dictionary popup showed, in the shape shimen's reports share. Everything past
/// <see cref="Where"/> is the server's own record of the spot when the report was made, so the report reads the same
/// after the book is tokenized again or removed
/// </summary>
/// <param name="App">Always <see cref="KavitaApp"/></param>
/// <param name="Reporter">The reporter's Kavita username when the report was made</param>
/// <param name="Shown">The index in <see cref="WordReportAnswerDto.Groups"/> of the tab that was open</param>
/// <param name="Versions">The page's tokenizer version string</param>
public sealed record WordReportDto(long Id, string App, DateTime CreatedAt, string Reporter, string Kind, string? Note,
    string? Expected, string Status, WordReportResolutionDto? Resolution, WordReportWhereDto Where,
    WordReportTextDto Text, WordReportTokenDto Token, WordReportAnswerDto Answer, int Shown, string Versions)
{
    public const string KavitaApp = "kavita";
}

/// <param name="At">When the resolution was last set, UTC</param>
public sealed record WordReportResolutionDto(string? Note, string? Ref, string? Version, DateTime At);

/// <summary>
/// Enough to send the same <c>POST api/dictionary/lookup</c> again
/// </summary>
public sealed record WordReportWhereDto(int SeriesId, int ChapterId, int Page, int Block, int S, int? Sub);

/// <param name="Text">The block's text</param>
/// <param name="S">UTF-16 offset of the reported token or part in <paramref name="Text"/></param>
/// <param name="E">UTF-16 offset just past it</param>
public sealed record WordReportTextDto(string Text, int S, int E);

/// <param name="Reading">The tokenizer's hiragana reading of this occurrence, or null</param>
/// <param name="Blind">The resolver was told the tokenizer chose the reading by fixed cost alone. Always false for a
/// part</param>
/// <param name="Marked">A furigana span of the block overlaps the token</param>
public sealed record WordReportTokenDto(string Surface, string Lemma, string Pos, string? Reading, bool Blind,
    bool Marked);

/// <summary>
/// The lookup's reading groups as the popup showed them, and how the resolver chose the first
/// </summary>
/// <param name="Groups">In the order the popup showed them</param>
/// <param name="Source">One of <see cref="ReadingSource"/>'s values</param>
/// <param name="Level">One of <see cref="ReadingLevel"/>'s values</param>
public sealed record WordReportAnswerDto(IList<WordReportGroupDto> Groups, string? Pick, string Source, string Level);

/// <param name="Gloss">The glosses of the group's first sense joined with "; ", or empty when it has none</param>
public sealed record WordReportGroupDto(IList<string> Readings, bool Common, int? Rank, string Gloss);

/// <summary>
/// What a report is about, as the wire spells it
/// </summary>
public static class WordReportKind
{
    public const string Reading = "reading";
    public const string Split = "split";
    public const string Definition = "definition";
    public const string Order = "order";
    public const string Other = "other";

    public static readonly IReadOnlyList<string> All = [Reading, Split, Definition, Order, Other];
}

/// <summary>
/// Where a report stands, as the wire spells it
/// </summary>
public static class WordReportStatus
{
    public const string Open = "open";
    public const string Proposed = "proposed";
    public const string Fixed = "fixed";
    public const string WontFix = "wontfix";

    public static readonly IReadOnlyList<string> All = [Open, Proposed, Fixed, WontFix];
}

public static class WordReportLimits
{
    public const int NoteLength = 1000;
    /// <summary>
    /// The longest resolution note, ref or version the fix runner can set
    /// </summary>
    public const int ResolutionFieldLength = 2000;
}

/// <summary>
/// A report as the service hands it to the store, already checked
/// </summary>
public sealed record NewWordReport(int UserId, string Reporter, string Kind, string? Note, string? Expected,
    WordReportWhereDto Where, WordReportTextDto Text, WordReportTokenDto Token, WordReportAnswerDto Answer, int Shown,
    string Versions);

/// <summary>
/// A stored report with the id of the user who made it, which the API never shows
/// </summary>
public sealed record StoredWordReport(int UserId, WordReportDto Report);
