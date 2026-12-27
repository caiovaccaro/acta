/**
 * LLM Provider Interface
 * Abstract interface for LLM providers (OpenAI, Anthropic, etc.)
 */

import type {
  ClassifyStanceParams,
  StanceClassification,
  ValidateQuestionParams,
  QuestionValidation,
  BatchClassifyStancesParams,
  QuestionReformulation,
  ReformulateQuestionParams,
  ValidateBarQuestionParams,
  BarQuestionValidation,
  TopicDiscoveryResult,
  QuestionDiscoveryResult,
} from './types';
import type {
  VerdictSummaryParams,
  VerdictSummaryResult,
} from './types.verdictSummary';

// Re-export types for convenience
export type {
  ClassifyStanceParams,
  StanceClassification,
  ValidateQuestionParams,
  QuestionValidation,
  BatchClassifyStancesParams,
  QuestionReformulation,
  ReformulateQuestionParams,
  ValidateBarQuestionParams,
  BarQuestionValidation,
  Stance,
  TopicDiscoveryResult,
  QuestionDiscoveryResult,
} from './types';
export type { VerdictSummaryParams, VerdictSummaryResult } from './types.verdictSummary';

/**
 * LLM Provider Interface
 * All LLM providers must implement this interface
 */
export interface LLMProvider {
  /**
   * Classify stance for an article-question pair
   * @param params - Classification parameters
   * @returns Stance classification with confidence and reasoning
   */
  classifyStance(params: ClassifyStanceParams): Promise<StanceClassification>;

  /**
   * Validate a question against the formulation framework
   * @param params - Validation parameters
   * @returns Validation results with check details
   */
  validateQuestion(params: ValidateQuestionParams): Promise<QuestionValidation>;

  /**
   * Batch classify multiple stances (for cost optimization)
   * @param params - Batch classification parameters
   * @returns Array of stance classifications
   */
  batchClassifyStances(
    params: BatchClassifyStancesParams
  ): Promise<StanceClassification[]>;

  /**
   * Generate reformulated question versions
   * @param params - Reformulation parameters
   * @returns Array of reformulated questions with improvements
   */
  reformulateQuestion(
    params: ReformulateQuestionParams
  ): Promise<QuestionReformulation[]>;

  /**
   * Validate if a question would be asked in a bar conversation
   * Checks if the question is simple, non-technical, and understandable by average person
   * @param params - Bar validation parameters
   * @returns Bar validation result
   */
  validateBarQuestion(
    params: ValidateBarQuestionParams
  ): Promise<BarQuestionValidation>;

  /**
   * Summarize a verdict given the question, verdict metrics, and contributing article stances.
   * Returns a short, neutral explanation of why the verdict is what it is.
   */
  summarizeVerdict(params: VerdictSummaryParams): Promise<VerdictSummaryResult>;

  /**
   * Generate a context blurb for a question based on articles.
   * Returns a 2-3 sentence context blurb explaining what the question is about.
   */
  generateQuestionContextBlurb(params: {
    question: { text: string; topicName?: string };
    articles: Array<{ id: string; title: string; textContent: string }>;
  }): Promise<{ blurb: string }>;

  /**
   * Generate timeline events from articles for a question or topic.
   * Returns a chronological list of key events.
   */
  generateTimelineEvents(params: {
    question: { text: string; topicName?: string };
    articles: Array<{
      id: string;
      title: string;
      textContent: string;
      publishedDate: string | null;
      outletName: string;
    }>;
  }): Promise<{ events: Array<{ date: string; title: string; description: string }> }>;

  /**
   * Generate overview bullets - a bullet list explaining the debate.
   */
  generateOverviewBullets(params: {
    question: { id: string; text: string; topicName?: string };
    verdict: { label: string; confidence: number };
    stances: Array<{
      articleTitle: string;
      outletName: string;
      stance: string;
      reasoning: string;
    }>;
  }): Promise<{ bullets: string[] }>;

  /**
   * Extract quotes from an article that support a specific stance.
   */
  extractQuotes(params: {
    article: { id: string; title: string; textContent: string; url: string };
    question: { text: string; topicName?: string };
    stance: string;
    maxQuotes?: number;
  }): Promise<{ quotes: Array<{ text: string }> }>;

  /**
   * Generate a featured perspective - a longer quote from a supporting article.
   */
  generateFeaturedPerspective(params: {
    question: { text: string; topicName?: string };
    verdict: { label: string };
    articles: Array<{
      id: string;
      title: string;
      textContent: string;
      outletName: string;
      stance: string;
      reasoning: string;
      confidence: number;
    }>;
  }): Promise<{
    quote: {
      text: string;
      articleId: string;
      articleTitle: string;
      outletName: string;
    };
  }>;

  /**
   * Discover topics from a set of articles (reactive discovery).
   */
  discoverTopicsFromArticles(
    articles: Array<{ id: string; title: string; textContent: string; excerpt?: string | null }>,
    catalog?: string[],
  ): Promise<TopicDiscoveryResult>;

  /**
   * Discover questions from a set of articles for a given topic (reactive discovery).
   */
  discoverQuestionsFromArticles(
    params: {
      topic: { id: string; name: string; description?: string | null };
      articles: Array<{ id: string; title: string; textContent: string; excerpt?: string | null }>;
    }
  ): Promise<QuestionDiscoveryResult>;

  /**
   * Get provider name
   * @returns Provider identifier string
   */
  getName(): string;

  /**
   * Check if provider is available
   * @returns True if provider is available, false otherwise
   */
  isAvailable(): Promise<boolean>;
}

