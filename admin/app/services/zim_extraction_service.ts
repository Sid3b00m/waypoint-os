import * as cheerio from 'cheerio'
import { HTML_SELECTORS_TO_REMOVE, NON_CONTENT_HEADING_PATTERNS } from '../../constants/zim_extraction.js'
import { extractStructuredContent } from '../utils/zim_html.js'
import logger from '@adonisjs/core/services/logger'
import { ExtractZIMChunkingStrategy, ExtractZIMContentOptions, ZIMContentChunk, ZIMArchiveMetadata } from '../../types/zim.js'
import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { isValidZimFile } from '../utils/fs.js'
import { UnrecoverableError } from 'bullmq'
import { hasResumeCursor } from '../utils/zim_batch_resume.js'
import { runZimHelper, ZimHelperError, type ZimMetadataKey } from '../utils/zim_helper.js'

// ZIM entries are read by the separate GPL-3.0 zim-helper program (see /zim-helper and
// app/utils/zim_helper.ts). This service only receives article HTML over a pipe and does the
// cleaning and chunking, so libzim is never loaded into the Command Center process.

export class ZIMExtractionService {

    private extractArchiveMetadata(meta: Partial<Record<ZimMetadataKey, string>>): ZIMArchiveMetadata {
        return {
            title: meta.Title || meta.Name || 'Unknown',
            creator: meta.Creator || 'Unknown',
            publisher: meta.Publisher || 'Unknown',
            date: meta.Date || 'Unknown',
            language: meta.Language || 'Unknown',
            description: meta.Description || '',
        }
    }

    /**
     * Breaks out a ZIM file's entries into their structured content form
     * to facilitate better indexing and retrieval.
     * Returns enhanced chunks with full article context and metadata.
     * 
     * @param filePath - Path to the ZIM file
     * @param opts - Options including maxArticles, strategy, onProgress, startOffset, and batchSize
     */
    async extractZIMContent(
        filePath: string,
        opts: ExtractZIMContentOptions = {}
    ): Promise<{ chunks: ZIMContentChunk[]; totalArticles: number; articlesProcessed: number; resumeAtDirent?: number }> {
        try {
            logger.info(`[ZIMExtractionService]: Processing ZIM file at path: ${filePath}`)
            
            // defensive - check if file still exists before opening
            // could have been deleted by another process or batch
            try {
                await access(filePath)
            } catch (error) {
                logger.error(`[ZIMExtractionService]: ZIM file not accessible: ${filePath}`)
                throw new Error(`ZIM file not found or not accessible: ${filePath}`)
            }

            // Validate ZIM magic number before opening with native library.
            // A corrupted file causes a native C++ abort that cannot be caught by JS.
            if (!(await isValidZimFile(filePath))) {
                throw new Error(`ZIM file is invalid or corrupted: ${filePath}`)
            }

            // resumeAtDirent seeks to a dirent offset. startOffset recounts articles
            // from the first dirent and is only the fallback when no cursor was stored.
            const startOffset = opts.startOffset || 0
            const batchSize = opts.batchSize || (opts.maxArticles || Infinity)
            const resumeAtDirent = hasResumeCursor(opts.resumeAtDirent) ? opts.resumeAtDirent : undefined

            if (resumeAtDirent !== undefined) {
                logger.info(`[ZIMExtractionService]: Seeking to dirent offset ${resumeAtDirent}`)
            } else if (startOffset > 0) {
                logger.warn(
                    `[ZIMExtractionService]: Batch offset ${startOffset} has no dirent cursor; scanning from the start of the archive`
                )
            }

            const args = ['articles', filePath]
            if (resumeAtDirent !== undefined) args.push('--resume-at', String(resumeAtDirent))
            else if (startOffset > 0) args.push('--skip-articles', String(startOffset))
            if (Number.isFinite(batchSize)) args.push('--limit', String(batchSize))

            let archiveMetadata: ZIMArchiveMetadata = this.extractArchiveMetadata({})
            let totalArticles = 0
            let articlesProcessed = 0
            let direntsConsumed = 0
            const toReturn: ZIMContentChunk[] = []

            try {
                for await (const line of runZimHelper(args)) {
                    if (line.type === 'archive') {
                        archiveMetadata = this.extractArchiveMetadata(line.metadata)
                        totalArticles = line.articleCount
                        logger.info(`[ZIMExtractionService]: Archive metadata - Title: ${archiveMetadata.title}, Language: ${archiveMetadata.language}`)
                        continue
                    }
                    if (line.type === 'end') {
                        direntsConsumed = line.direntsConsumed
                        continue
                    }
                    if (line.type !== 'article') continue

                    const html = this.getCleanedHTMLString(line.html)

                    const strategy = opts.strategy || this.chooseChunkingStrategy(html);
                    logger.debug(`[ZIMExtractionService]: Chosen chunking strategy for path ${line.path}: ${strategy}`)

                    // Generate a unique document ID. All chunks from same article will share it
                    const documentId = randomUUID()
                    const articleTitle = line.title || line.path

                    let chunks: ZIMContentChunk[]

                    if (strategy === 'structured') {
                        const structured = extractStructuredContent(html)
                        chunks = structured.sections.map(s => ({
                            text: s.text,
                            articleTitle,
                            articlePath: line.path,
                            sectionTitle: s.heading,
                            fullTitle: `${articleTitle} - ${s.heading}`,
                            hierarchy: `${articleTitle} > ${s.heading}`,
                            sectionLevel: s.level,
                            documentId,
                            archiveMetadata,
                            strategy,
                        }))
                    } else {
                        // Simple strategy - entire article as one chunk
                        const text = this.extractTextFromHTML(html) || ''
                        chunks = [{
                            text,
                            articleTitle,
                            articlePath: line.path,
                            sectionTitle: articleTitle, // Same as article for simple strategy
                            fullTitle: articleTitle,
                            hierarchy: articleTitle,
                            documentId,
                            archiveMetadata,
                            strategy,
                        }]
                    }

                    logger.debug(`Extracted ${chunks.length} chunks from article at path: ${line.path} using strategy: ${strategy}`)

                    const nonEmptyChunks = chunks.filter(c => c.text.trim().length > 0)
                    logger.debug(`After filtering empty chunks, ${nonEmptyChunks.length} chunks remain for article at path: ${line.path}`)
                    toReturn.push(...nonEmptyChunks)
                    articlesProcessed++

                    if (opts.onProgress) {
                        opts.onProgress(articlesProcessed, totalArticles)
                    }
                }
            } catch (error) {
                // A cursor past the end means the file changed under the job; retrying cannot fix that.
                if (error instanceof ZimHelperError && error.code === 'cursor_past_end') {
                    throw new UnrecoverableError(error.message)
                }
                throw error
            }

            logger.info(`[ZIMExtractionService]: Completed processing ZIM file. Total articles processed: ${articlesProcessed}`)
            logger.debug("Final structured content sample:", toReturn.slice(0, 3).map(c => ({
                articleTitle: c.articleTitle,
                sectionTitle: c.sectionTitle,
                hierarchy: c.hierarchy,
                textPreview: c.text.substring(0, 100)
            })))
            logger.debug("Total structured sections extracted:", toReturn.length)
            const nextDirent = (resumeAtDirent ?? 0) + direntsConsumed
            return {
                chunks: toReturn,
                totalArticles,
                articlesProcessed,
                resumeAtDirent: nextDirent > 0 ? nextDirent : undefined,
            }
        } catch (error) {
            logger.error('Error processing ZIM file:', error)
            throw error
        }
    }

    private chooseChunkingStrategy(html: string, options = {
        forceStrategy: null as ExtractZIMChunkingStrategy | null,
    }): ExtractZIMChunkingStrategy {
        const {
            forceStrategy = null,
        } = options;

        if (forceStrategy) return forceStrategy;

        // Use a simple analysis to determin if the HTML has any meaningful structure
        // that we can leverage for better chunking. If not, we'll just chunk it as one big piece of text.
        return this.hasStructuredHeadings(html) ? 'structured' : 'simple';
    }

    private getCleanedHTMLString(rawString: string): string {
        const $ = cheerio.load(rawString);

        HTML_SELECTORS_TO_REMOVE.forEach((selector) => {
            $(selector).remove()
        });

        return $.html();
    }

    private extractTextFromHTML(html: string): string | null {
        try {
            const $ = cheerio.load(html)

            // Search body first, then root if body is absent
            const text = $('body').length ? $('body').text() : $.root().text()

            return text.replace(/\s+/g, ' ').replace(/\n\s*\n/g, '\n').trim()
        } catch (error) {
            logger.error('Error extracting text from HTML:', error)
            return null
        }
    }

    private hasStructuredHeadings(html: string): boolean {
        const $ = cheerio.load(html);

        const headings = $('h2, h3').toArray();

        // Consider it structured if it has at least 2 headings to break content into meaningful sections
        if (headings.length < 2) return false;

        // Check that headings have substantial content between them
        let sectionsWithContent = 0;

        for (const heading of headings) {
            const $heading = $(heading);
            const headingText = $heading.text().trim();

            // Skip empty or very short headings, likely not meaningful
            if (headingText.length < 3) continue;

            // Skip common non-content headings
            if (NON_CONTENT_HEADING_PATTERNS.some(pattern => pattern.test(headingText))) {
                continue;
            }

            // Content until next heading
            let contentLength = 0;
            let $next = $heading.next();

            while ($next.length && !$next.is('h1, h2, h3, h4')) {
                contentLength += $next.text().trim().length;
                $next = $next.next();
            }

            // Consider it a real section if it has at least 100 chars of content
            if (contentLength >= 100) {
                sectionsWithContent++;
            }
        }

        // Require at least 2 sections with substantial content
        return sectionsWithContent >= 2;
    }
}
