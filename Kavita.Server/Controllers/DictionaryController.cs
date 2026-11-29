using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Kavita.API.Database;
using Kavita.API.Services;
using Kavita.Common;
using Kavita.Models.Constants;
using Kavita.Models.DTOs.Dictionary;
using Kavita.Server.Attributes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Kavita.Server.Controllers;

/// <summary>
/// Tokens, word lookups and word reports for the EPUB reader's dictionary popup, and the queue the AI analysis runner
/// works from
/// </summary>
public class DictionaryController(IDictionaryService dictionaryService, IUnitOfWork unitOfWork) : BaseApiController
{
    public const int DefaultPassageLimit = 4;
    public const int MaxPassageLimit = 20;

    /// <summary>
    /// The page's blocks with their tokens and phrases, the words they point at with their senses, and the stored AI
    /// answers, with each top-level word's hint and the user's saved choice. That's everything <see cref="Lookup"/> reads,
    /// so the reader can answer a tap on this page itself. The saved choices make the answer the user's own, so it's
    /// never cached
    /// </summary>
    /// <param name="page">0-based, as the book reader counts pages</param>
    /// <returns>No content when the page isn't tokenized yet. It moves up the queue, and DictionaryPagesReady follows.
    /// Also no content while reading.db is being upgraded</returns>
    [ChapterAccess]
    [HttpGet("epub-page")]
    public async Task<ActionResult<EpubPageTokensDto>> GetEpubPage(int chapterId, int page)
    {
        var tokens = await dictionaryService.GetEpubPageAsync(UserId, chapterId, page, HttpContext.RequestAborted);
        return tokens == null ? NoContent() : Ok(tokens);
    }

    /// <summary>
    /// The tapped word with its senses, its AI answer and its parts
    /// </summary>
    /// <returns>No content when nothing can be looked up at that offset, which the reader treats as a miss</returns>
    [HttpPost("lookup")]
    public async Task<ActionResult<DictionaryLookupResultDto>> Lookup(DictionaryLookupRequestDto dto)
    {
        var ct = HttpContext.RequestAborted;
        if (!User.IsInRole(PolicyConstants.AdminRole) &&
            !await unitOfWork.UserRepository.HasAccessToChapter(UserId, dto.ChapterId, ct)) return NotFound();

        var result = await dictionaryService.LookupAsync(UserId, dto, ct);
        return result == null ? NoContent() : Ok(result);
    }

    /// <summary>
    /// Saves the reading the user picked for a word in a series, in place of any saved before. Later lookups of the
    /// word anywhere in the series open on it
    /// </summary>
    /// <returns>400 when the reading isn't a reading of one of the word's groups, 404 without access to the series, and
    /// 503 while reading.db is being upgraded</returns>
    [HttpPut("reading-choice")]
    public async Task<ActionResult> SaveReadingChoice(ReadingChoiceDto dto)
    {
        var ct = HttpContext.RequestAborted;
        if (!User.IsInRole(PolicyConstants.AdminRole) &&
            !await unitOfWork.UserRepository.HasAccessToSeries(UserId, dto.SeriesId, ct)) return NotFound();

        try
        {
            await dictionaryService.SaveReadingChoiceAsync(UserId, dto, ct);
        }
        catch (KavitaException ex)
        {
            return BadRequest(ex.Message);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
        return Ok();
    }

    /// <summary>
    /// Clears the user's saved reading for a word in a series. Clearing one that isn't saved succeeds
    /// </summary>
    /// <returns>503 while reading.db is being upgraded</returns>
    [SeriesAccess]
    [HttpDelete("reading-choice")]
    public async Task<ActionResult> ClearReadingChoice(int seriesId, long wordId)
    {
        try
        {
            await dictionaryService.ClearReadingChoiceAsync(UserId, seriesId, wordId, HttpContext.RequestAborted);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
        return Ok();
    }

    /// <summary>
    /// Reports a problem with what the popup showed for a token or a part. The server looks the spot up again and keeps
    /// what it finds with the report
    /// </summary>
    /// <returns>The stored report. 400 for a bad kind, a note over 1000 characters, or an expected reading that isn't a
    /// reading of one of the word's groups, 404 without access to the chapter or when nothing can be looked up there,
    /// and 503 while reading.db is being upgraded</returns>
    [HttpPost("reports")]
    public async Task<ActionResult<WordReportDto>> CreateReport(WordReportRequestDto dto)
    {
        var ct = HttpContext.RequestAborted;
        if (!User.IsInRole(PolicyConstants.AdminRole) &&
            !await unitOfWork.UserRepository.HasAccessToChapter(UserId, dto.ChapterId, ct)) return NotFound();

        try
        {
            var report = await dictionaryService.CreateReportAsync(UserId, Username ?? string.Empty, dto, ct);
            return report == null ? NotFound() : Ok(report);
        }
        catch (KavitaException ex)
        {
            return BadRequest(ex.Message);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Reports newest first. An admin gets everyone's and anyone else their own
    /// </summary>
    /// <param name="status">Only reports in this status, or all when left out</param>
    /// <returns>400 for an unknown status, and 503 while reading.db is being upgraded</returns>
    [HttpGet("reports")]
    public async Task<ActionResult<IList<WordReportDto>>> GetReports(string? status = null)
    {
        var userId = User.IsInRole(PolicyConstants.AdminRole) ? (int?) null : UserId;
        try
        {
            return Ok(await dictionaryService.GetReportsAsync(userId, status, HttpContext.RequestAborted));
        }
        catch (KavitaException ex)
        {
            return BadRequest(ex.Message);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Sets a report's status and resolution, which the fix runner does
    /// </summary>
    /// <returns>The updated report. 400 for an unknown status, 404 when there's no report with that id, and 503 while
    /// reading.db is being upgraded</returns>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpPatch("reports/{id:long}")]
    public async Task<ActionResult<WordReportDto>> UpdateReport(long id, WordReportUpdateDto dto)
    {
        try
        {
            var report = await dictionaryService.UpdateReportAsync(id, dto, HttpContext.RequestAborted);
            return report == null ? NotFound() : Ok(report);
        }
        catch (KavitaException ex)
        {
            return BadRequest(ex.Message);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Withdraws an open report. The reporter or an admin can
    /// </summary>
    /// <returns>400 when the report isn't open, 404 when there's no report with that id the user can withdraw, and 503
    /// while reading.db is being upgraded</returns>
    [HttpDelete("reports/{id:long}")]
    public async Task<ActionResult> DeleteReport(long id)
    {
        try
        {
            var deleted = await dictionaryService.DeleteReportAsync(UserId, User.IsInRole(PolicyConstants.AdminRole), id,
                HttpContext.RequestAborted);
            return deleted ? Ok() : NotFound();
        }
        catch (KavitaException ex)
        {
            return BadRequest(ex.Message);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Looks the report's spot up again with the current build, as the reporter would see it, so the fix runner can
    /// tell whether a fix landed. It changes nothing
    /// </summary>
    /// <param name="sameVersion">The fix changes only the resolver or the UI, so no rescan is expected</param>
    /// <returns>The answer now. 404 with a <see cref="WordReportGoneDto"/> when there's no such report or its spot can't
    /// be looked up, and 503 while reading.db is being upgraded</returns>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpPost("reports/{id:long}/check")]
    public async Task<ActionResult<WordReportCheckDto>> CheckReport(long id, bool sameVersion = false)
    {
        try
        {
            var outcome = await dictionaryService.CheckReportAsync(id, sameVersion, HttpContext.RequestAborted);
            if (outcome == null) return NotFound(NoSuchReport);
            return outcome.Check == null ? NotFound(outcome.Gone) : Ok(outcome.Check);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Moves the report's chapter to the front of the tokenizing queue, its page first. It holds whether the
    /// library-wide rescan is queued before or after this call
    /// </summary>
    /// <returns>Whether the page is waiting to be tokenized now. 404 with a <see cref="WordReportGoneDto"/> when there's
    /// no such report or its chapter is gone, and 503 while reading.db is being upgraded</returns>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpPost("reports/{id:long}/prioritize")]
    public async Task<ActionResult<WordReportPrioritizeDto>> PrioritizeReport(long id)
    {
        try
        {
            var outcome = await dictionaryService.PrioritizeReportAsync(id, HttpContext.RequestAborted);
            if (outcome == null) return NotFound(NoSuchReport);
            return outcome.Result == null ? NotFound(outcome.Gone) : Ok(outcome.Result);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// How many of the user's own reports were resolved since the user last saw them, and how many of other users'
    /// reports were fixed since the user last opened Word Reports
    /// </summary>
    /// <returns>503 while reading.db is being upgraded</returns>
    [HttpGet("reports/news")]
    public async Task<ActionResult<WordReportNewsDto>> GetReportNews()
    {
        try
        {
            return Ok(await dictionaryService.GetReportNewsAsync(UserId, HttpContext.RequestAborted));
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Marks the user's resolved reports seen and records that the user opened Word Reports
    /// </summary>
    /// <returns>503 while reading.db is being upgraded</returns>
    [HttpPost("reports/seen")]
    public async Task<ActionResult> MarkReportsSeen()
    {
        try
        {
            await dictionaryService.MarkReportsSeenAsync(UserId, HttpContext.RequestAborted);
            return Ok();
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Other users' fixed reports, newest first, with the word and the fix but no sentence text
    /// </summary>
    /// <returns>503 while reading.db is being upgraded</returns>
    [HttpGet("reports/fixed")]
    public async Task<ActionResult<IList<WordReportFixedDto>>> GetFixedReports()
    {
        try
        {
            return Ok(await dictionaryService.GetFixedReportsAsync(UserId, HttpContext.RequestAborted));
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    private static readonly WordReportGoneDto NoSuchReport =
        new(WordReportGoneReason.Report, "There's no report with that id");

    /// <summary>
    /// Moves the chapter and the one after it ahead in the tokenizing and analysis queues. The reader calls this when
    /// the chapter opens
    /// </summary>
    [ChapterAccess]
    [HttpPost("chapter/prioritize")]
    public async Task<ActionResult> PrioritizeChapter(int chapterId)
    {
        try
        {
            await dictionaryService.PrioritizeChapterAsync(chapterId, HttpContext.RequestAborted);
        }
        catch (ReadingStoreNotReadyException)
        {
            // The worker reaches the chapter on its own once the upgrade is done
        }
        return Ok();
    }

    /// <summary>
    /// Queues AI analysis of every EPUB in the series, behind anything a reader has open
    /// </summary>
    /// <returns>How many files were queued, or 503 while reading.db is being upgraded</returns>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpPost("series/analyze")]
    public async Task<ActionResult<int>> AnalyzeSeries(DictionarySeriesRequestDto dto)
    {
        try
        {
            return Ok(await dictionaryService.AnalyzeSeriesAsync(dto.SeriesId, HttpContext.RequestAborted));
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    /// <summary>
    /// Clears the series' AI answers and its analysis request. Its tokens stay, so lookups keep working
    /// </summary>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpPost("series/remove")]
    public async Task<ActionResult> RemoveSeries(DictionarySeriesRequestDto dto)
    {
        try
        {
            await dictionaryService.RemoveSeriesAsync(dto.SeriesId, HttpContext.RequestAborted);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
        return Ok();
    }

    /// <summary>
    /// Passages of book text with the occurrences in them that still need an AI answer, highest priority first
    /// </summary>
    /// <param name="limit">Passages to return, 4 when left out and at most 20</param>
    /// <param name="minPriority">Leaves out rows below this priority</param>
    /// <returns>No content when nothing is waiting or reading.db is being upgraded</returns>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpGet("analysis/pending")]
    public async Task<ActionResult<IList<AnalysisPassageDto>>> GetPendingAnalysis(int? limit, int minPriority = 0)
    {
        var count = Math.Clamp(limit ?? DefaultPassageLimit, 1, MaxPassageLimit);
        try
        {
            var passages = await dictionaryService.GetPendingAnalysisAsync(count, minPriority, HttpContext.RequestAborted);
            return passages.Count == 0 ? NoContent() : Ok(passages);
        }
        catch (ReadingStoreNotReadyException)
        {
            return NoContent();
        }
    }

    /// <summary>
    /// Stores the runner's answers. Each answer is checked on its own, so one bad answer doesn't lose the rest
    /// </summary>
    /// <returns>How many were stored, and why each of the others wasn't. 503 while reading.db is being upgraded, with
    /// nothing stored</returns>
    [Authorize(Policy = PolicyGroups.AdminPolicy)]
    [HttpPost("analysis")]
    public async Task<ActionResult<AnalysisStoreResultDto>> StoreAnalysis(AnalysisStoreRequestDto dto)
    {
        try
        {
            return Ok(await dictionaryService.StoreAnalysisAsync(dto, HttpContext.RequestAborted));
        }
        catch (KavitaException ex)
        {
            return BadRequest(ex.Message);
        }
        catch (ReadingStoreNotReadyException ex)
        {
            return NotReady(ex);
        }
    }

    private ObjectResult NotReady(ReadingStoreNotReadyException ex) =>
        StatusCode(StatusCodes.Status503ServiceUnavailable, ex.Message);
}
