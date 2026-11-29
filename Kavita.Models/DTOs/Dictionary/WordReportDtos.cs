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

    /// <summary>
    /// The reporter acknowledged the report's resolution, by opening Word Reports after it was set. A change of
    /// status or resolution clears it
    /// </summary>
    public bool Seen { get; init; }
}

/// <summary>
/// <c>POST api/dictionary/reports/{id}/check</c>. The lookup at the report's spot now, as the reporter would get it
/// </summary>
/// <param name="Rescanned">The page's tokenizer version differs from the report's <see cref="WordReportDto.Versions"/>,
/// or the caller said the fix changes no tokens</param>
/// <param name="Versions">The page's tokenizer version now</param>
/// <param name="Answer">In the same shape as <see cref="WordReportDto.Answer"/></param>
/// <param name="Matches">Whether the popup now opens on a group holding <see cref="WordReportDto.Expected"/>, or null
/// when the report has none</param>
public sealed record WordReportCheckDto(bool Rescanned, string Versions, WordReportAnswerDto Answer, bool? Matches);

/// <summary>
/// The body of a 404 from <c>check</c> or <c>prioritize</c>, so the fix runner can tell why nothing was looked up
/// </summary>
/// <param name="Reason">One of <see cref="WordReportGoneReason"/>'s values</param>
public sealed record WordReportGoneDto(string Reason, string Message);

/// <summary>
/// Why a report's spot can't be looked up, as the wire spells it
/// </summary>
public static class WordReportGoneReason
{
    /// <summary>
    /// There's no report with that id
    /// </summary>
    public const string Report = "report";
    /// <summary>
    /// The chapter has no EPUB file any more, so the book was removed or replaced
    /// </summary>
    public const string Chapter = "chapter";
    /// <summary>
    /// The page has no tokens to serve, because it's waiting to be tokenized, failed, or no longer exists
    /// </summary>
    public const string Page = "page";
    /// <summary>
    /// The page is tokenized and nothing with a word starts at the spot any more
    /// </summary>
    public const string Token = "token";
}

/// <summary>
/// What <c>check</c> found. Exactly one of the two is set
/// </summary>
public sealed record WordReportCheckOutcome(WordReportCheckDto? Check, WordReportGoneDto? Gone);

/// <summary>
/// <c>POST api/dictionary/reports/{id}/prioritize</c>
/// </summary>
/// <param name="Queued">The reported page is waiting to be tokenized now. When false the raise still holds, and the
/// page goes first once a rescan queues it</param>
/// <param name="State">The reported page's unit state, pending, refresh, done or failed, or missing when it has
/// none</param>
public sealed record WordReportPrioritizeDto(bool Queued, string State);

/// <summary>
/// What <c>prioritize</c> did. Exactly one of the two is set
/// </summary>
public sealed record WordReportPrioritizeOutcome(WordReportPrioritizeDto? Result, WordReportGoneDto? Gone);

/// <summary>
/// <c>GET api/dictionary/reports/news</c>
/// </summary>
/// <param name="Mine">The caller's resolved reports, fixed or wontfix, that the caller hasn't seen</param>
/// <param name="Others">Other users' reports fixed since the caller last opened Word Reports</param>
public sealed record WordReportNewsDto(int Mine, int Others);

/// <summary>
/// Another user's fixed report as <c>GET api/dictionary/reports/fixed</c> lists it. It holds no sentence text, since
/// the caller may not have access to that book
/// </summary>
/// <param name="FixedAt">When the resolution was set, or when the report was made if it has none, UTC</param>
public sealed record WordReportFixedDto(long Id, string Reporter, string Kind, string Lemma, string Surface,
    string? Note, string? Version, DateTime FixedAt);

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
    /// <summary>
    /// The statuses a reporter is told about
    /// </summary>
    public static readonly IReadOnlyList<string> Resolved = [Fixed, WontFix];
}

public static class WordReportLimits
{
    public const int NoteLength = 1000;
    /// <summary>
    /// The longest resolution note, ref or version the fix runner can set
    /// </summary>
    public const int ResolutionFieldLength = 2000;
    /// <summary>
    /// The most reports <c>GET reports/fixed</c> lists
    /// </summary>
    public const int FixedListLength = 100;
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
