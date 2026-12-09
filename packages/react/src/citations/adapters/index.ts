/**
 * `@anypreview/react/citations`: turn AI provider citations into AnyPreview citations, and convert
 * targets to and from W3C Web Annotation selectors. Pure functions with no dependencies; import
 * them only where you need them, so viewers that don't use them don't load them.
 */
export type { Citation, CitationTarget, CitationStatus, CitationResult, QuoteTarget, CharsTarget, PagesTarget, RegionTarget, CellsTarget, SlideTarget } from '../types';
export type { AdapterOptions, AdapterResult, SkippedCitation, SkipReason, ShownSource, SourceOptions } from './common';
export { fromClaude, type ClaudeOptions, type ClaudeCitationData } from './claude';
export { fromOpenAI, type OpenAIOptions, type OpenAICitationData, type OpenAIUrlCitationData } from './openai';
export { fromGemini, type GeminiOptions, type GeminiCitationData } from './gemini';
export { fromAzureLayout, fromTextract, type AzureLayoutOptions, type AzureCitationData, type TextractOptions, type TextractCitationData } from './regions';
export { toW3C, fromW3C, PDF_FRAGMENT, MEDIA_FRAGMENT, CSV_FRAGMENT, type W3CSelector, type TextQuoteSelector, type TextPositionSelector, type FragmentSelector, type RangeSelector, type SvgSelector, type ToW3COptions } from './w3c';
