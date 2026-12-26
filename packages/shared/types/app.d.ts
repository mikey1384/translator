declare module '@shared-types/app' {
  import type { SubtitleStylePresetKey } from '@shared/constants/subtitle-styles';
  import type { FFmpegService } from '@app/services';
  import type { FileManager } from '@app/services';

  // =========================================
  // === General & Utility Types
  // =========================================

  export type AnalyticsPrivacyState = {
    enabled: boolean;
    revision: number;
    status: 'ready' | 'saving' | 'pending';
  };

  export type VideoQuality =
    | 'high'
    | 'mid'
    | 'low'
    | '4320p'
    | '2160p'
    | '1440p'
    | '1080p'
    | '720p'
    | '480p'
    | '360p'
    | '240p';

  export type PurchaseFunnelEvent =
    | 'credit_checkout_button_shown'
    | 'credit_checkout_button_clicked'
    | 'credit_checkout_session_created'
    | 'credit_checkout_opened'
    | 'credit_checkout_completed'
    | 'credit_checkout_failed'
    | 'credit_checkout_cancelled'
    | 'byo_unlock_button_shown'
    | 'byo_unlock_button_clicked'
    | 'byo_unlock_session_created'
    | 'byo_unlock_opened'
    | 'byo_unlock_completed'
    | 'byo_unlock_failed'
    | 'byo_unlock_cancelled'
    | 'free_preview_ready'
    | 'free_preview_offer_clicked'
    | 'free_preview_resumed'
    | 'free_preview_dismissed'
    | 'free_preview_completed'
    | 'free_preview_failed';

  /**
   * Anonymous daily counts the renderer may add: which home link button was
   * used, and the download handoff card's lifecycle. Event names only.
   */
  export type HandoffFunnelEvent =
    | 'home_translate_clicked'
    | 'home_download_only_clicked'
    | 'download_handoff_shown'
    | 'download_handoff_clicked'
    | 'download_handoff_dismissed'
    | 'preview_sample_eligible'
    | 'preview_sample_started'
    | 'preview_sample_watched'
    | 'preview_sample_card_clicked'
    | 'preview_sample_player_clicked';

  /**
   * The one-tap answer to "What held you back?" after the free-preview offer
   * is dismissed. Anonymous daily counts, event names only.
   */
  export type FreePreviewDismissReasonEvent =
    | 'free_preview_dismiss_price'
    | 'free_preview_dismiss_quality'
    | 'free_preview_dismiss_enough'
    | 'free_preview_dismiss_trying'
    | 'free_preview_dismiss_download_only';

  /** Where a transcription/translation run was started from, when tracked. */
  export type ProductStartTrigger = 'download_handoff';

  export type CreditPackId = 'MICRO' | 'STARTER' | 'STANDARD' | 'PRO';

  export type PurchasePlacement =
    | 'zero-credit-banner'
    | 'credit-ran-out-dialog'
    | 'settings-credit-card'
    | 'settings-byo'
    | 'agent'
    | 'free-preview-offer';

  export type PurchaseFailureReason =
    | 'network_error'
    | 'api_error'
    | 'stripe_error'
    | 'settlement_timeout'
    | 'already_pending'
    | 'unknown';

  export interface AgentBridgeRequest {
    method: string;
    params?: Record<string, unknown>;
    responseChannel: string;
    /** Unforgeable main-process generation for a history start request. */
    historyRouteToken?: string;
    /** Persistent MCP job whose workspace owns this request. */
    mcpJobId?: string;
    /** Unforgeable main-process generation for an MCP job start request. */
    mcpJobRouteToken?: string;
  }

  export interface CancelOperationResult {
    success: boolean;
    error?: string;
    message?: string;
  }

  export interface UpdateRequiredNotice {
    error: 'update-required';
    message: string;
    minVersion?: string;
    clientVersion?: string;
    downloadUrl?: string;
    source?: 'stage5-api' | 'relay' | 'unknown';
  }

  export interface ErrorReportSystemInfo {
    platform: string;
    arch: string;
    release?: string;
    cpu?: string;
    isAppleSilicon?: boolean;
  }

  /** Why the latest download failed, with identifying details removed. */
  export interface DownloadFailureDiagnostic {
    at: string;
    /** Host name only, never the full link. */
    site: string | null;
    reason: string | null;
    exitCode: number | null;
    systemCode: string | null;
    timedOut: boolean;
  }

  export interface ErrorReportContext {
    generatedAt: string;
    app: {
      name: string;
      version: string;
      isPackaged: boolean;
      environment: 'development' | 'production';
      electronVersion?: string;
      chromeVersion?: string;
      nodeVersion?: string;
      logFilePath?: string | null;
    };
    system: ErrorReportSystemInfo;
    endpoints: {
      stage5ApiUrl: string;
      relayUrl: string;
    };
    mainLog: {
      available: boolean;
      tail: string;
      error?: string;
      lineCount: number;
    };
    lastDownloadFailure?: DownloadFailureDiagnostic | null;
  }

  // =========================================
  // === File Operations
  // =========================================

  export interface OpenFileOptions {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
    multiple?: boolean;
    properties?: (
      | 'openFile'
      | 'openDirectory'
      | 'multiSelections'
      | 'showHiddenFiles'
      | 'createDirectory'
      | 'promptToCreate'
      | 'noResolveAliases'
      | 'treatPackageAsDirectory'
      | 'dontAddToRecent'
    )[];
  }

  export interface OpenFileResult {
    canceled: boolean;
    filePaths: string[];
    bookmarks?: string[];
    fileContents?: string[];
    error?: string;
  }

  export interface SaveFileOptions {
    content?: string;
    sourcePath?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
    filePath?: string;
    forceDialog?: boolean;
    title?: string;
  }

  export interface SaveFileResult {
    success: boolean;
    canceled?: boolean;
    filePath?: string;
    error?: string;
  }

  export type SubtitleDocumentLinkedFileRole = 'import' | 'export';
  export type SubtitleSourceProvenance =
    | 'youtube_automatic_captions'
    | 'mcp_persistent_job';

  export interface TranscriptionCoverage {
    endSec: number;
    durationSec: number;
  }

  export interface SubtitleDocumentMeta {
    transcriptionCoverage?: TranscriptionCoverage | null;
    id: string;
    title: string | null;
    sourceVideoPath?: string | null;
    sourceVideoAssetIdentity?: string | null;
    sourceUrl?: string | null;
    sourceProvenance?: SubtitleSourceProvenance | null;
    subtitleKind?: StoredSubtitleKind | null;
    targetLanguage?: string | null;
    importFilePath?: string | null;
    lastExportPath?: string | null;
    activeLinkedFilePath?: string | null;
    activeLinkedFileMode?: SubtitleDisplayMode | null;
    activeLinkedFileRole?: SubtitleDocumentLinkedFileRole | null;
    createdAt: string;
    updatedAt: string;
    /** New transcripts are always 'elevenlabs'; 'whisper' marks legacy saves. */
    transcriptionEngine?: 'elevenlabs' | 'whisper' | null;
  }

  export interface SaveSubtitleDocumentRecordOptions {
    transcriptionCoverage?: TranscriptionCoverage | null;
    documentId?: string | null;
    title?: string | null;
    segments: SrtSegment[];
    sourceVideoPath?: string | null;
    sourceVideoAssetIdentity?: string | null;
    sourceUrl?: string | null;
    sourceProvenance?: SubtitleSourceProvenance | null;
    subtitleKind?: StoredSubtitleKind | null;
    targetLanguage?: string | null;
    importFilePath?: string | null;
    importSrtContent?: string | null;
    importMode?: SubtitleDisplayMode | null;
    exportFilePath?: string | null;
    exportSrtContent?: string | null;
    exportMode?: SubtitleDisplayMode | null;
    activeLinkedFilePath?: string | null;
    activeLinkedFileMode?: SubtitleDisplayMode | null;
    activeLinkedFileRole?: SubtitleDocumentLinkedFileRole | null;
    transcriptionEngine?: 'elevenlabs' | 'whisper' | null;
  }

  export interface SaveSubtitleDocumentRecordResult {
    success: boolean;
    document?: SubtitleDocumentMeta;
    error?: string;
  }

  export interface ReadSubtitleDocumentOptions {
    documentId: string;
  }

  export interface ReadSubtitleDocumentResult {
    success: boolean;
    document?: SubtitleDocumentMeta;
    segments?: SrtSegment[];
    error?: string;
  }

  export interface FindSubtitleDocumentForFileOptions {
    filePath: string;
    srtContent: string;
  }

  export interface FindSubtitleDocumentForFileResult {
    success: boolean;
    found?: boolean;
    document?: SubtitleDocumentMeta;
    segments?: SrtSegment[];
    fileMode?: SubtitleDisplayMode | null;
    fileRole?: SubtitleDocumentLinkedFileRole | null;
    error?: string;
  }

  export interface FindSubtitleDocumentForSourceOptions {
    sourceVideoPath?: string | null;
    sourceVideoAssetIdentity?: string | null;
    sourceUrl?: string | null;
    subtitleKind?: StoredSubtitleKind | null;
    targetLanguage?: string | null;
  }

  export interface FindSubtitleDocumentForSourceResult {
    success: boolean;
    found?: boolean;
    document?: SubtitleDocumentMeta;
    segments?: SrtSegment[];
    error?: string;
  }

  export interface DetachSubtitleDocumentSourceOptions {
    documentId: string;
  }

  export interface DetachSubtitleDocumentSourceResult {
    success: boolean;
    updated?: boolean;
    document?: SubtitleDocumentMeta;
    error?: string;
  }

  export interface SaveSubtitleDocumentOptions {
    documentId?: string | null;
    documentTitle?: string | null;
    segments: SrtSegment[];
    srtContent: string;
    fileMode?: SubtitleDisplayMode | null;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
    filePath?: string;
    forceDialog?: boolean;
    title?: string;
    sourceVideoPath?: string | null;
    sourceVideoAssetIdentity?: string | null;
    sourceUrl?: string | null;
    sourceProvenance?: SubtitleSourceProvenance | null;
    subtitleKind?: StoredSubtitleKind | null;
    targetLanguage?: string | null;
    importFilePath?: string | null;
    importSrtContent?: string | null;
    importMode?: SubtitleDisplayMode | null;
    activeLinkedFilePath?: string | null;
    activeLinkedFileMode?: SubtitleDisplayMode | null;
    activeLinkedFileRole?: SubtitleDocumentLinkedFileRole | null;
    transcriptionEngine?: 'elevenlabs' | 'whisper' | null;
    /** Main-process authorization gate for an agent-selected destination. */
    requireAgentPathAuthorization?: boolean;
  }

  export interface SaveSubtitleDocumentResult {
    status: 'success' | 'warning' | 'cancelled' | 'error';
    filePath?: string;
    warning?: string;
    error?: string;
    metadataCacheSaved?: boolean;
    sidecarSaved?: boolean;
    document?: SubtitleDocumentMeta;
  }

  export interface ReadSavedSubtitleMetadataOptions {
    filePath: string;
    srtContent: string;
  }

  export interface ReadSavedSubtitleMetadataResult {
    success: boolean;
    found?: boolean;
    segments?: SrtSegment[];
    error?: string;
  }

  export interface DeleteFileOptions {
    filePath: string;
  }

  export interface DeleteFileResult {
    success: boolean;
    error?: string;
  }

  export type StoredSubtitleKind = 'transcription' | 'translation';

  export interface StoredSubtitleEntry {
    id: string;
    kind: StoredSubtitleKind;
    targetLanguage: string | null;
    filePath: string;
    sourceVideoPaths: string[];
    sourceVideoAssetIdentities: string[];
    sourceUrls: string[];
    createdAt: string;
    updatedAt: string;
  }

  export interface StoredTranscriptAnalysisEntry {
    id: string;
    transcriptHash: string;
    summaryLanguage: string;
    effortLevel: SummaryEffortLevel;
    filePath: string;
    sourceVideoPaths: string[];
    sourceUrls: string[];
    libraryEntryIds: string[];
    createdAt: string;
    updatedAt: string;
  }

  export type StoredHighlightClipKind = 'single' | 'combined';
  export type StoredHighlightClipAspectMode =
    | 'vertical_reframe'
    | 'vertical_fit'
    | 'original';

  export interface StoredHighlightClip {
    kind: StoredHighlightClipKind;
    /** Single: the clip's interval key. Combined: the ordered selection key. */
    artifactKey: string;
    aspectMode: StoredHighlightClipAspectMode;
    videoPath: string;
    createdAt: string;
    /** The captions burned into the clip; absent on clips from older builds. */
    captionSignature?: string;
  }

  export interface StoredTranscriptAnalysisArtifact {
    summary: string;
    sections: TranscriptSummarySection[];
    highlights: TranscriptHighlight[];
    highlightStatus: TranscriptHighlightStatus;
  }

  export interface FileData {
    name: string;
    path: string;
    size: number;
    type: string;
  }

  // =========================================
  // === Video Metadata & Playback
  // =========================================

  export interface VideoMetadataResult {
    success: boolean;
    metadata?: {
      duration: number;
      width: number;
      height: number;
      frameRate: number;
      rotation?: number;
      displayWidth?: number;
      displayHeight?: number;
    };
    error?: string;
    code?: string;
    details?: string;
  }

  // =========================================
  // === Progress Callbacks
  // =========================================

  export interface ProgressPayload {
    percent: number;
    stage: string;
    phaseKey?: string;
    current?: number;
    total?: number;
    unit?: string;
    etaSeconds?: number;
    partialResult?: string;
    partialSegments?: SrtSegment[];
    error?: string;
    cancelled?: boolean;
    warning?: string;
    batchStartIndex?: number;
    operationId?: string;
    model?: string;
  }

  /** Preload strips Electron's internal event before invoking renderer code. */
  export type ProgressEventCallback = (progress: ProgressPayload) => void;
  export type ProgressCallback = ProgressEventCallback;

  // =========================================
  // === URL Processing
  // =========================================

  export interface ProcessUrlOptions {
    url: string;
    quality?: VideoQuality;
    operationId?: string;
    webVideo?: WebVideoSelection;
  }

  /** Opaque, tab-owned references. Media URLs and request headers stay in main. */
  export interface WebVideoSelection {
    discoveryId: string;
    candidateId: string;
  }

  export interface WebVideoCandidate {
    id: string;
    title: string;
    durationSec?: number;
    width?: number;
    height?: number;
    thumbnailUrl?: string;
  }

  export interface DiscoverWebVideoOptions {
    url: string;
    operationId: string;
    interactive?: boolean;
    /**
     * The link's own download already failed (a platform link such as
     * Reddit): open the in-app browser directly, without another page probe.
     */
    afterLinkFailure?: boolean;
    labels: {
      title: string;
      instruction: string;
      starting?: string;
      choose: string;
      cancel: string;
      protected: string;
      live: string;
      /** Shown when a video is chosen while an ad is playing. */
      adPlaying?: string;
      direction: 'ltr' | 'rtl';
    };
  }

  export interface DiscoverWebVideoResult {
    success: boolean;
    discoveryId?: string;
    candidates?: WebVideoCandidate[];
    cancelled?: boolean;
    errorCode?:
      | 'no_video'
      | 'protected_video'
      | 'browser_required'
      | 'discovery_failed';
  }

  /**
   * A link refused before any media was fetched: a channel or playlist, or a
   * live broadcast.
   */
  export interface ProcessUrlRejection {
    code: 'collection_url' | 'live_stream';
  }

  export interface ProcessUrlResult {
    success: boolean;
    webVideoId?: string;
    subtitles?: string;
    captionRecovery?: {
      kind: 'youtube_automatic_captions';
      mediaFailure: 'http_403';
      languageCode: string;
    };
    videoPath?: string;
    filePath?: string;
    filename?: string;
    title?: string;
    thumbnailUrl?: string;
    channel?: string;
    channelUrl?: string;
    durationSec?: number;
    uploadedAt?: string;
    size?: number;
    fileUrl?: string;
    originalVideoPath?: string;
    error?: string;
    /** Why the download failed (UrlDownloadErrorCode); localize this, not `error`. */
    errorCode?: string;
    rejection?: ProcessUrlRejection;
    operationId?: string;
    cancelled?: boolean;
  }

  export interface ProcessUrlPendingResultAction {
    success: boolean;
    filePath?: string;
    error?: string;
  }

  /** Monthly free top-up from the Stage5 API (/credits monthlyFree). */
  export interface MonthlyFreeCreditsInfo {
    credits: number;
    month: string;
    refreshesOn: string;
  }

  export interface VideoSuggestionDownloadHistoryItem {
    id: string;
    folderId?: string;
    sourceUrl: string;
    /** Distinguishes separate videos embedded on the same page. */
    webVideoId?: string;
    title: string;
    thumbnailUrl?: string;
    channel?: string;
    channelUrl?: string;
    durationSec?: number;
    uploadedAt?: string;
    downloadedAtIso: string;
    localPath?: string;
    /** Main-process classification for display/action gating; never trusted on input. */
    managedLocalFile?: boolean;
  }

  export type VideoSuggestionDownloadHistoryMutation =
    | { type: 'get' }
    | { type: 'upsert'; item: VideoSuggestionDownloadHistoryItem }
    | { type: 'delete-file'; id: string; expectedLocalPath: string }
    | {
        type: 'delete-file-and-history';
        id: string;
        expectedLocalPath: string;
      }
    | { type: 'remove'; id: string; reclaimPath?: string }
    | { type: 'rollback-upsert'; id: string; reclaimPath?: string }
    | { type: 'replace-path'; previousPath: string; savedPath: string };

  export interface VideoSuggestionDownloadHistoryMutationRequest {
    mutation: VideoSuggestionDownloadHistoryMutation;
    seedItems?: VideoSuggestionDownloadHistoryItem[];
    mountedPaths?: string[];
  }

  export interface VideoSuggestionDownloadHistoryMutationResult {
    success: boolean;
    items: VideoSuggestionDownloadHistoryItem[];
    deletion?: {
      operation: 'delete-file' | 'delete-file-and-history';
      diskOutcome: 'deleted' | 'already_absent' | 'deferred' | 'failed';
      historyOutcome: 'retained' | 'removed' | 'pending';
      deferredReason?:
        | 'mounted'
        | 'intent_persistence_failed'
        | 'disk_reclaim_failed'
        | 'history_persistence_failed'
        | 'history_conflict'
        | 'intent_cleanup_failed';
      recovered?: boolean;
    };
    error?: string;
  }

  export type DownloadFolderRequest =
    | { action: 'list' }
    | { action: 'create'; name: string; private: boolean; password?: string }
    | { action: 'rename'; folderId: string; name: string }
    | { action: 'delete-folder' | 'lock' | 'entries'; folderId: string }
    | { action: 'unlock'; folderId: string; password: string }
    | { action: 'move'; folderId: string; itemId: string }
    | { action: 'delete-entry'; folderId: string; entryId: string }
    | { action: 'export'; folderId: string; entryId: string; title: string }
    | {
        action: 'open';
        folderId: string;
        entryId: string;
        labels: { lock: string; privateFolder: string };
      };
  export interface DownloadFolderInfo {
    id: string;
    name?: string;
    private: boolean;
    locked: boolean;
    count?: number;
    pending?: boolean;
  }
  export interface DownloadFolderResult {
    success: boolean;
    error?: string;
    folderId?: string;
    folders?: DownloadFolderInfo[];
    entries?: { id: string; title: string; ready: boolean }[];
  }

  export interface SetMountedUrlDownloadLibraryPathsOptions {
    filePaths: string[];
  }

  export interface CleanupAcceptedProcessedUrlOptions {
    operationId: string;
    filePath: string;
  }

  export type UrlProgressCallback = (progress: {
    percent: number;
    stage: string;
    error?: string;
    errorCode?: string;
    operationId?: string;
    current?: number;
    total?: number;
  }) => void;

  export type ByoTextProviderPreference = 'openai' | 'anthropic' | 'gemini';
  export type ByoGeminiDraftModel =
    | 'gemini-3.5-flash-lite'
    | 'gemini-4-hydrogen'
    | 'gemini-4-neon';
  export type ByoGeminiReviewModel = 'gemini-4-neon' | 'gemini-4-carbon';
  export type ByoGeminiSummaryModel =
    | 'gemini-4-hydrogen'
    | 'gemini-4-neon'
    | 'gemini-4-carbon';

  export type VideoSuggestionModelPreference =
    | 'default'
    | 'quality'
    | 'gpt-6.1-sol'
    | 'gpt-5.5'
    | 'claude-sonnet-5-5'
    | 'claude-opus-5-5'
    | 'gemini-4-hydrogen'
    | 'gemini-4-neon'
    | 'gemini-4-carbon';
  export type Stage5VideoSuggestionMode = 'standard' | 'high';
  export type ByoVideoSuggestionModel =
    | 'gpt-6.1-sol'
    | 'gpt-5.5'
    | 'claude-sonnet-5-5'
    | 'claude-opus-5-5'
    | 'gemini-4-hydrogen'
    | 'gemini-4-neon'
    | 'gemini-4-carbon'
    // Migration-only compatibility states for legacy unified preferences.
    | 'follow-draft'
    | 'follow-review';

  // Chat-completions-style tool calling, used across every AI provider
  // path (Stage5 relay, BYO OpenAI, BYO Anthropic). Anthropic adapters
  // translate these to/from tool_use / tool_result blocks.
  export interface ChatToolDefinition {
    type: 'function';
    function: {
      name: string;
      description?: string;
      parameters: Record<string, unknown>;
    };
  }

  export interface ChatToolCall {
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }

  export type ChatToolChoice = 'auto' | 'required';

  export type VideoSuggestionRecency =
    | 'any'
    | 'day'
    | 'week'
    | 'month'
    | 'year';

  export type VideoSuggestionStageKey = 'answerer' | 'planner' | 'retrieval';

  export type VideoSuggestionStageState = 'pending' | 'running' | 'cleared';

  export type VideoSuggestionViewTab = 'results' | 'history' | 'channels';

  export interface VideoSuggestionMessage {
    role: 'user' | 'assistant';
    content: string;
  }

  export interface VideoSuggestionResultItem {
    id: string;
    title: string;
    url: string;
    thumbnailUrl?: string;
    channel?: string;
    channelUrl?: string;
    durationSec?: number;
    uploadedAt?: string;
    viewCount?: number;
  }

  export interface VideoSuggestionPreferenceSlots {
    topic?: string;
  }

  export interface VideoSuggestionContextToggles {
    includeDownloadHistory?: boolean;
    includeWatchedChannels?: boolean;
  }

  export interface VideoSuggestionChatRequest {
    history: VideoSuggestionMessage[];
    modelPreference?: VideoSuggestionModelPreference;
    preferredLanguage?: string;
    preferredLanguageName?: string;
    targetCountry?: string;
    youtubeRegionCode?: string;
    youtubeSearchLanguage?: string;
    preferredRecency?: VideoSuggestionRecency;
    savedPreferences?: VideoSuggestionPreferenceSlots;
    continuationId?: string;
    searchQueryOverride?: string;
    excludeUrls?: string[];
    contextToggles?: VideoSuggestionContextToggles;
    recentDownloadTitles?: string[];
    recentChannelNames?: string[];
    operationId?: string;
  }

  export interface VideoSuggestionChatResult {
    success: boolean;
    assistantMessage: string;
    searchQuery?: string;
    youtubeRegionCode?: string;
    youtubeSearchLanguage?: string;
    results?: VideoSuggestionResultItem[];
    capturedPreferences?: VideoSuggestionPreferenceSlots;
    continuationId?: string;
    resolvedModel: string;
    error?: string;
  }

  export type VideoSuggestionProgressPhase =
    | 'planning'
    | 'searching'
    | 'ranking'
    | 'finalizing'
    | 'done'
    | 'error';

  export interface VideoSuggestionProgress {
    operationId: string;
    phase: VideoSuggestionProgressPhase;
    message?: string;
    elapsedMs?: number;
    searchQuery?: string;
    assistantPreview?: string;
    resultCount?: number;
    partialResults?: VideoSuggestionResultItem[];
    // True when partialResults is the agent's final ranked selection —
    // the renderer replaces the streamed candidate list instead of merging.
    resultsFinal?: boolean;
    stageKey?: VideoSuggestionStageKey;
    stageIndex?: number;
    stageTotal?: number;
    stageState?: VideoSuggestionStageState;
    stageOutcome?: string;
    // Starts a genuinely new plan inside the same Search More operation.
    resetPipelineStages?: boolean;
  }

  // =========================================
  // === Subtitle Generation & Processing
  // =========================================

  export interface SrtSegment {
    id: string;
    /** Original transcript cue identities, retained across merges/splits. */
    sourceCueIds?: string[];
    index: number;
    start: number;
    end: number;
    original: string;
    translation?: string;
    /** Durable checkpoint for the current source, translation and language. */
    translationReview?: {
      status: 'pending' | 'complete';
      targetLanguage: string;
      contentFingerprint: string;
      /** Explicit Keep draft choice, invalidated when either text changes. */
      acceptedFingerprint?: string;
    };
    reviewedInBatch?: number;
    _oldText?: string;
    avg_logprob?: number;
    no_speech_prob?: number;
    // Word timings are stored relative to the segment start.
    words?: { start: number; end: number; word: string }[];
  }

  export interface SubtitleHandlerServices {
    ffmpegService: FFmpegService;
    fileManager: FileManager;
  }

  export interface TranscriptSummarySegment {
    start: number;
    end: number;
    text: string;
  }

  export interface HighlightEditorialPlan {
    /** Clip-relative seconds. Shots cover the entire clip, with no gaps. */
    shots: Array<{
      start: number;
      end: number;
      centerX: number;
      centerY: number;
      zoom: number;
    }>;
    /** Authored, source-faithful phrase timing; not inferred word alignment. */
    captions: Array<{
      start: number;
      end: number;
      text: string;
      emphasis?: string;
    }>;
    label?: string;
  }

  export interface TranscriptHighlight {
    editorial?: HighlightEditorialPlan;
    editorialSourceSignature?: string;
    id?: string;
    start: number;
    end: number;
    title?: string;
    description?: string;
    score?: number;
    confidence?: number;
    category?: string;
    justification?: string;
    videoPath?: string; // populated when server cuts clips
    /**
     * Signature of the subtitle lines this highlight covered when it was
     * found (see highlightSourceCueSignature). Lets an analysis survive
     * subtitle edits: only highlights whose own lines changed are marked.
     */
    sourceCueSignature?: string;
    /** UI only, never saved: this highlight's lines changed since then. */
    cuesChanged?: boolean;
    lineStart?: number;
    lineEnd?: number;
  }

  export interface TranscriptSummarySection {
    index: number;
    title: string;
    content: string;
  }

  export type SummaryEffortLevel = 'standard' | 'high';
  export type TranscriptHighlightStatus =
    | 'complete'
    | 'degraded'
    | 'not_requested';

  export interface TranscriptSummaryRequest {
    segments: TranscriptSummarySegment[];
    targetLanguage: string;
    operationId?: string;
    videoPath?: string | null;
    includeHighlights?: boolean;
    effortLevel?: SummaryEffortLevel;
  }

  export interface TranscriptSummaryResult {
    success: boolean;
    summary?: string;
    sections?: TranscriptSummarySection[];
    highlights?: TranscriptHighlight[];
    highlightStatus?: TranscriptHighlightStatus;
    error?: string;
    cancelled?: boolean;
    operationId: string;
  }

  export interface TranscriptSummaryProgress {
    percent: number;
    stage: string;
    error?: string;
    partialSummary?: string;
    partialHighlights?: TranscriptHighlight[];
    partialSections?: TranscriptSummarySection[];
    current?: number;
    total?: number;
    operationId?: string;
  }

  export type HighlightAspectMode =
    | 'vertical'
    | 'vertical_reframe'
    | 'vertical_fit'
    | 'original';

  export interface CutHighlightClipRequest {
    videoPath: string;
    highlight: TranscriptHighlight;
    operationId?: string;
    aspectMode?: HighlightAspectMode;
  }

  export interface CutHighlightClipResult {
    sourceRanges?: Array<{ start: number; end: number }>;
    success: boolean;
    highlight?: TranscriptHighlight;
    error?: string;
    cancelled?: boolean;
    operationId: string;
  }

  export interface HighlightCutProgress {
    percent: number;
    stage: string;
    operationId?: string;
    highlightId?: string;
    error?: string;
    highlight?: TranscriptHighlight;
  }

  export interface CutCombinedHighlightsRequest {
    videoPath: string;
    highlights: TranscriptHighlight[];
    operationId?: string;
    aspectMode?: HighlightAspectMode;
  }

  export interface CutCombinedHighlightsResult {
    sourceRanges?: Array<{ start: number; end: number }>;
    success: boolean;
    videoPath?: string;
    error?: string;
    cancelled?: boolean;
    operationId: string;
  }

  export interface CombinedHighlightCutProgress {
    percent: number;
    stage: string;
    operationId?: string;
    error?: string;
  }

  interface GenerateSubtitlesFromAudioArgs {
    inputAudioPath: string;
    progressCallback?: GenerateProgressCallback;
    signal: AbortSignal;
    operationId?: string;
    services: {
      ffmpegService: FFmpegService;
      fileManager: FileManager;
    };
    options?: {
      targetLang?: string;
    };
  }

  interface GenerateProgressCallback {
    (progress: {
      percent: number;
      stage: string;
      /** Machine-readable phase key for ETA / progress logic. */
      phaseKey?: string;
      partialResult?: string;
      partialSegments?: SrtSegment[];
      current?: number;
      total?: number;
      /** Unit for current/total counters (e.g. "chunks", "segments"). */
      unit?: string;
      /** Numeric remaining-time hint from the backend when available. */
      etaSeconds?: number;
      error?: string;
      /** Final packet of a job the user stopped (not a failure). */
      cancelled?: boolean;
      batchStartIndex?: number;
      operationId?: string;
      /** AI model or provider being used (e.g., "ElevenLabs Dubbing", "ElevenLabs TTS") */
      model?: string;
    });
  }

  export interface GenerateSubtitlesOptions {
    operationId?: string;
    videoPath?: string;
    videoFile?: File;
    /** Stable original source path used for durable transcription recovery. */
    sourceMediaPath?: string;
    /** Stable fallback identity used when the source has no reusable filesystem path. */
    durableRecoverySeed?: string;
    /**
     * Free preview: transcribe only the first N seconds, the part the
     * balance covers. The rest is transcribed later with transcribeRemaining.
     */
    previewEndSec?: number;
    targetLanguage: string;
    streamResults?: boolean;
    filters?: { name: string; extensions: string[] }[];
    multiple?: boolean;
    sourceLang?: string;
    /** Job details for the credit record; filled in by the IPC wrapper. */
    jobContext?: import('../helpers/job-details').JobContext;
  }

  export interface GenerateSubtitlesResult {
    transcriptionCoverage?: TranscriptionCoverage;
    partialSegments?: SrtSegment[];
    cancelled?: boolean;
    subtitles?: string;
    segments?: SrtSegment[];
    error?: string;
    success: boolean;
    transcriptionEngine?: 'elevenlabs' | 'whisper' | null;
    /** Language the transcription engine heard, when it reports one. */
    detectedLanguage?: string;
  }

  // =========================================
  // === Subtitle Translation
  // =========================================

  export interface TranslateSubtitlesOptions {
    /** Preserve multiline source text and cue identity without an SRT round trip. */
    segments?: SrtSegment[];
    subtitles: string;
    sourceLanguage?: string;
    targetLanguage: string;
    operationId?: string;
    /** Anonymous counts only: where this run was started from. */
    analyticsTrigger?: ProductStartTrigger;
    qualityTranslation?: boolean; // true = include review, false = skip review
    /** Resume only pending review cues, without translating completed drafts. */
    reviewOnly?: boolean;
    /** Job details for the credit record; filled in by the IPC wrapper. */
    jobContext?: import('../helpers/job-details').JobContext;
  }

  export interface TranslationReviewOutcome {
    status: 'complete' | 'incomplete' | 'not_requested';
    completed: number;
    total: number;
    reason?: 'insufficient_credits' | 'provider_error';
  }

  export interface TranslateSubtitlesResult {
    translatedSegments?: SrtSegment[];
    review?: TranslationReviewOutcome;
    /** Completed work from a failed run; never implies a complete translation. */
    partialSegments?: SrtSegment[];
    success: boolean;
    translatedSubtitles?: string;
    cancelled?: boolean;
    error?: string;
    operationId?: string;
  }

  // Single-line translate with explicit context
  export interface TranslateOneLineOptions {
    segment: SrtSegment;
    contextBefore?: SrtSegment[];
    contextAfter?: SrtSegment[];
    targetLanguage: string;
    operationId?: string;
  }

  export interface TranslateOneLineResult {
    success: boolean;
    translation?: string;
    translationReview?: SrtSegment['translationReview'];
    review?: TranslationReviewOutcome;
    cancelled?: boolean;
    error?: string;
    operationId: string;
  }

  // Single-line transcription with context and precise audio segment
  export interface TranscribeOneLineOptions {
    videoPath: string;
    sourceUrl?: string | null;
    segment: { start: number; end: number };
    promptContext?: string;
    operationId?: string;
  }

  export interface TranscribeOneLineResult {
    success: boolean;
    transcript?: string;
    segments?: SrtSegment[];
    cancelled?: boolean;
    error?: string;
    operationId: string;
  }

  // Transcribe remaining portion of a video (append-mode)
  export interface TranscribeRemainingOptions {
    videoPath: string;
    sourceUrl?: string | null;
    start: number;
    end?: number;
    operationId?: string;
    /** Job details for the credit record; filled in by the IPC wrapper. */
    jobContext?: import('../helpers/job-details').JobContext;
  }

  export interface TranscribeRemainingResult {
    transcriptionCoverage?: TranscriptionCoverage;
    success: boolean;
    segments?: SrtSegment[];
    cancelled?: boolean;
    error?: string;
    operationId: string;
  }

  // =========================================
  // === Dubbing / Voice Synthesis
  // =========================================

  export interface DubSegmentPayload {
    start: number;
    end: number;
    original?: string;
    translation?: string;
    index?: number;
    targetDuration?: number;
    ambientMix?: number;
  }

  export interface DubSubtitlesOptions {
    segments: DubSegmentPayload[];
    videoPath?: string | null;
    targetLanguage?: string;
    voice?: string;
    quality?: 'standard' | 'high';
    operationId: string;
    ambientMix?: number;
    videoDurationSeconds?: number;
    sourceLanguage?: string;
  }

  export interface DubSubtitlesResult {
    success: boolean;
    audioPath?: string;
    videoPath?: string;
    cancelled?: boolean;
    error?: string;
    operationId: string;
    segments?: Array<{
      index: number;
      audioBase64: string;
      targetDuration?: number;
    }>;
    segmentCount?: number;
    chunkCount?: number;
    format?: string;
    voice?: string;
    model?: string;
  }

  export interface PreviewDubVoiceOptions {
    voice: string;
    text?: string;
  }

  export interface PreviewDubVoiceResult {
    success: boolean;
    audioBase64?: string;
    format?: string;
    error?: string;
  }

  interface TranslateBatchArgs {
    batch: {
      segments: any[];
      startIndex: number;
      endIndex: number;
      targetLang?: string;
      contextBefore?: SrtSegment[];
      contextAfter?: SrtSegment[];
    };
    targetLang: string;
    operationId: string;
    signal?: AbortSignal;
  }

  export interface ReviewTranslationBatchArgs {
    segments: SrtSegment[];
    startIndex: number;
    endIndex: number;
    targetLang: string;
  }

  export interface CancelTranslationResult {
    success: boolean;
    error?: string;
  }

  // =========================================
  // === Subtitle Editing
  // =========================================

  export type SubtitleDisplayMode = 'original' | 'translation' | 'dual';

  export type EditField = 'start' | 'end' | 'original' | 'translation';
  export type EditArgs = {
    index: number;
    field: EditField;
    value: number | string;
  };

  // =========================================
  // === Subtitle Rendering
  // =========================================

  export type SubtitleRenderState =
    | {
        mode: 'editorial';
        text: string;
        emphasis?: string;
        label?: string;
        scale?: number;
      }
    | {
        mode: 'plain';
        text: string;
      };

  export interface SubtitleRenderEvent {
    timeMs: number;
    state: SubtitleRenderState;
  }

  export interface RenderSubtitlesOptions {
    fontSizePx: number;
    operationId: string;
    srtContent: string;
    subtitleSegments?: SrtSegment[];
    editorialCaptions?: HighlightEditorialPlan;
    outputDir: string;
    /** Optional explicit save path used by trusted local automation. */
    outputSavePath?: string;
    /** Keep a preview clip at an app-generated library path, without a save dialog. */
    outputToLibrary?: boolean;
    /** Explicitly authorize replacing an existing automation output file. */
    outputOverwrite?: boolean;
    /**
     * Where the export sheet saves: the default folder, or a path the user
     * picked in the app's own save dialog. Omitted: ask after rendering.
     */
    exportDestination?: { mode: 'default' } | { mode: 'chosen'; path: string };
    videoDuration: number;
    videoWidth: number;
    videoHeight: number;
    frameRate: number;
    originalVideoPath?: string;
    overlayMode?: 'overlayOnVideo' | 'blackVideo';
    stylePreset?: SubtitleStylePresetKey;
    outputMode?: SubtitleDisplayMode;
    /** Canonical preview-to-render selection and resolved output geometry. */
    subtitleRenderSpec?: Record<string, unknown>;
    displayWidth?: number;
    displayHeight?: number;
    videoRotationDeg?: number;
  }

  export interface SubtitleExportDiagnostics {
    policy: string;
    sourceVideoCodec: string | null;
    sourceVideoBitRate: number | null;
    width: number;
    height: number;
    frameRate: number;
    videoCodecArgs: string[];
    audioCodecArgs: string[];
    rateControl: 'bitrate-with-resolution-floor' | 'constant-quality';
    targetBitRate: number | null;
    softwareFallback: boolean;
    fastStart: boolean;
    overlayFormat: string;
  }

  export interface ExposedRenderResult {
    success: boolean;
    outputPath?: string;
    error?: string;
    cancelled?: boolean;
    operationId: string;
    exportDiagnostics?: SubtitleExportDiagnostics;
  }

  // =========================================
  // === Monetisation / Credits
  // =========================================
  export interface CreditBalanceResult {
    success: boolean;
    creditBalance?: number;
    balanceHours?: number;
    creditsPerHour?: number;
    updatedAt?: string;
    error?: string;
  }

  export interface AllByoSettings {
    openAiKeyPresent: boolean;
    anthropicKeyPresent: boolean;
    geminiKeyPresent: boolean;
    elevenLabsKeyPresent: boolean;
    useByoOpenAi: boolean;
    useByoAnthropic: boolean;
    useByoGemini: boolean;
    useByoElevenLabs: boolean;
    useApiKeysMode: boolean;
    preferClaudeTranslation: boolean;
    preferClaudeReview: boolean;
    preferClaudeSummary: boolean;
    preferredTranslationProvider: ByoTextProviderPreference;
    preferredReviewProvider: ByoTextProviderPreference;
    preferredSummaryProvider: ByoTextProviderPreference;
    byoGeminiDraftModel: ByoGeminiDraftModel;
    byoGeminiReviewModel: ByoGeminiReviewModel;
    byoGeminiSummaryModel: ByoGeminiSummaryModel;
    videoSuggestionModelPreference: VideoSuggestionModelPreference;
    stage5VideoSuggestionMode: Stage5VideoSuggestionMode;
    byoVideoSuggestionModel: ByoVideoSuggestionModel;
    preferredTranscriptionProvider: 'elevenlabs' | 'stage5';
    preferredDubbingProvider: 'elevenlabs' | 'stage5';
    stage5DubbingTtsProvider: 'elevenlabs';
  }

  export interface EntitlementsSnapshot {
    byoOpenAi: boolean;
    byoAnthropic: boolean;
    byoGemini?: boolean;
    byoElevenLabs: boolean;
    stage5AnthropicReviewAvailable: boolean;
    fetchedAt?: string;
  }

  export type CreditTransferFailure = {
    success: false;
    error: string;
    message: string;
  };

  export type CreditTransferCodeResult =
    | {
        success: true;
        code: string;
        expiresInMinutes: number;
        transferableCredits: number;
        byoUnlock: boolean;
      }
    | CreditTransferFailure;

  export type CreditTransferRedeemResult =
    | {
        success: true;
        transferredCredits: number;
        creditBalance: number;
        byoUnlock: boolean;
      }
    | CreditTransferFailure;

  /** A saved API key as the renderer sees it: never the key itself. */
  export type StoredApiKeySummary = { present: boolean; last4: string | null };

  /** Which pack a credit checkout broadcast is about, when main knows it. */
  export type CheckoutTransitionInfo = {
    packId?: string;
    /** Packs bought in the one payment; absent means one. */
    quantity?: number;
  };

  export type CreditHistorySummary = {
    everHadCredits: boolean;
    onlyWelcomeCredits: boolean;
    everPaid?: boolean;
  };

  export type AgentMcpClientId =
    | 'claude-code'
    | 'codex'
    | 'gemini-cli'
    | 'antigravity'
    | 'claude-desktop';

  export type AgentMcpConnectResult = {
    status:
      | 'connected'
      | 'already-connected'
      | 'app-not-found'
      | 'cli-not-found'
      | 'failed';
    client: AgentMcpClientId;
    command?: string;
    /** Where to get the app when status is 'app-not-found'. */
    downloadUrl?: string;
    /** Failure reason; `message` is raw detail for the "Details" disclosure. */
    reason?:
      | 'cli_failed'
      | 'config_invalid'
      | 'write_failed'
      | 'launcher_missing';
    message?: string;
    configPath?: string;
    backupPath?: string;
  };

  export interface PostInstallUpdateNotice {
    version: string;
    releaseName?: string;
    releaseDate?: string;
    notes: string;
  }

  // =========================================
  // === Electron API (Main -> Renderer Communication Contract)
  // =========================================

  interface ElectronAPI {
    cancelPngRender: (operationId: string) => void;
    requestPngRenderCancel: (operationId: string) => Promise<{
      accepted: boolean;
      reason: 'accepted' | 'save_phase' | 'cancel_pending' | 'not_found';
    }>;
    requestPngRenderStatus: (operationId: string) => Promise<{
      active: boolean;
      savePhase: boolean;
    }>;
    saveFile: (options: SaveFileOptions) => Promise<SaveFileResult>;
    saveSubtitleDocumentRecord: (
      options: SaveSubtitleDocumentRecordOptions
    ) => Promise<SaveSubtitleDocumentRecordResult>;
    readSubtitleDocument: (
      options: ReadSubtitleDocumentOptions
    ) => Promise<ReadSubtitleDocumentResult>;
    findSubtitleDocumentForFile: (
      options: FindSubtitleDocumentForFileOptions
    ) => Promise<FindSubtitleDocumentForFileResult>;
    findSubtitleDocumentForSource: (
      options: FindSubtitleDocumentForSourceOptions
    ) => Promise<FindSubtitleDocumentForSourceResult>;
    detachSubtitleDocumentSource: (
      options: DetachSubtitleDocumentSourceOptions
    ) => Promise<DetachSubtitleDocumentSourceResult>;
    saveSubtitleDocument: (
      options: SaveSubtitleDocumentOptions
    ) => Promise<SaveSubtitleDocumentResult>;
    openFile: (options?: OpenFileOptions) => Promise<OpenFileResult>;
    readSavedSubtitleMetadata: (
      options: ReadSavedSubtitleMetadataOptions
    ) => Promise<ReadSavedSubtitleMetadataResult>;
    moveFile: (
      sourcePath: string,
      destinationPath: string
    ) => Promise<{ success?: boolean; error?: string }>;
    deleteFile: (options: DeleteFileOptions) => Promise<DeleteFileResult>;
    copyFile: (
      sourcePath: string,
      destinationPath: string
    ) => Promise<{ success?: boolean; error?: string }>;
    readFileContent: (filePath: string) => Promise<{
      success: boolean;
      data?: ArrayBuffer | ArrayBufferView;
      error?: string;
    }>;
    getFileSize: (
      filePath: string
    ) => Promise<{ success: boolean; sizeBytes?: number; error?: string }>;
    getFileIdentity: (filePath: string) => Promise<{
      success: boolean;
      identity?: string;
      sizeBytes?: number;
      mtimeMs?: number;
      birthtimeMs?: number;
      dev?: number;
      ino?: number;
      error?: string;
    }>;
    getDiskSpace: (filePath: string) => Promise<{
      success: boolean;
      freeBytes?: number;
      totalBytes?: number;
      error?: string;
    }>;
    getTempDiskSpace: () => Promise<{
      success: boolean;
      freeBytes?: number;
      totalBytes?: number;
      error?: string;
    }>;
    saveStoredSubtitleArtifact: (options: {
      content: string;
      segments?: SrtSegment[];
      kind: StoredSubtitleKind;
      targetLanguage?: string | null;
      sourceVideoPath?: string | null;
      sourceUrl?: string | null;
      titleHint?: string | null;
    }) => Promise<{
      success: boolean;
      entry?: StoredSubtitleEntry;
      error?: string;
    }>;
    findStoredSubtitleForVideo: (options: {
      sourceVideoPath?: string | null;
      sourceUrl?: string | null;
      targetLanguage?: string | null;
    }) => Promise<{
      success: boolean;
      entry?: StoredSubtitleEntry | null;
      content?: string;
      segments?: SrtSegment[];
      error?: string;
    }>;
    syncStoredSubtitleVideoPath: (
      previousPath: string,
      savedPath: string
    ) => Promise<{ success: boolean; updated?: boolean; error?: string }>;
    rememberStoredSubtitleVideoPath: (
      entryId: string,
      sourceVideoPath: string
    ) => Promise<{ success: boolean; updated?: boolean; error?: string }>;
    detachStoredSubtitleSource: (options: {
      entryId: string;
      sourceVideoPath?: string | null;
      sourceUrl?: string | null;
    }) => Promise<{ success: boolean; updated?: boolean; error?: string }>;
    deleteStoredSubtitleEntry: (
      entryId: string
    ) => Promise<{ success: boolean; removed?: boolean; error?: string }>;
    saveStoredTranscriptAnalysis: (options: {
      transcriptHash: string;
      summaryLanguage: string;
      effortLevel: SummaryEffortLevel;
      summary: string;
      sections?: TranscriptSummarySection[] | null;
      highlights?: TranscriptHighlight[] | null;
      highlightStatus?: TranscriptHighlightStatus | null;
      sourceVideoPath?: string | null;
      sourceUrl?: string | null;
      libraryEntryId?: string | null;
    }) => Promise<{
      success: boolean;
      entry?: StoredTranscriptAnalysisEntry;
      error?: string;
    }>;
    findStoredTranscriptAnalysis: (options: {
      transcriptHash: string;
      summaryLanguage: string;
      effortLevel: SummaryEffortLevel;
      sourceVideoPath?: string | null;
      sourceUrl?: string | null;
      libraryEntryId?: string | null;
      allowOtherVariant?: boolean;
      allowOtherTranscript?: boolean;
    }) => Promise<{
      success: boolean;
      entry?: StoredTranscriptAnalysisEntry | null;
      analysis?: StoredTranscriptAnalysisArtifact;
      transcriptChanged?: boolean;
      error?: string;
    }>;
    recordHighlightClip: (options: {
      sourceIdentity: string;
      kind: StoredHighlightClipKind;
      artifactKey: string;
      aspectMode: StoredHighlightClipAspectMode;
      videoPath: string;
      captionSignature?: string;
    }) => Promise<{
      success: boolean;
      clip?: StoredHighlightClip;
      error?: string;
    }>;
    listHighlightClips: (options: { sourceIdentity: string }) => Promise<{
      success: boolean;
      clips?: StoredHighlightClip[];
      error?: string;
    }>;

    hasVideoTrack: (filePath: string) => Promise<boolean>;
    getVideoMetadata: (filePath: string) => Promise<VideoMetadataResult>;
    saveVideoPlaybackPosition: (
      filePath: string,
      position: number
    ) => Promise<void>;
    getVideoPlaybackPosition: (filePath: string) => Promise<number | null>;

    generateSubtitles: (
      options: GenerateSubtitlesOptions
    ) => Promise<GenerateSubtitlesResult>;
    onGenerateSubtitlesProgress: (
      callback: ProgressEventCallback | null
    ) => () => void;
    onMergeSubtitlesProgress: (
      callback: ProgressEventCallback | null
    ) => () => void;
    onDubSubtitlesProgress: (
      callback: ProgressEventCallback | null
    ) => () => void;

    translateSubtitles: (
      options: TranslateSubtitlesOptions
    ) => Promise<TranslateSubtitlesResult>;
    dubSubtitles: (options: DubSubtitlesOptions) => Promise<DubSubtitlesResult>;
    previewDubVoice: (
      options: PreviewDubVoiceOptions
    ) => Promise<PreviewDubVoiceResult>;
    translateOneLine: (
      options: TranslateOneLineOptions
    ) => Promise<TranslateOneLineResult>;
    transcribeOneLine: (
      options: TranscribeOneLineOptions
    ) => Promise<TranscribeOneLineResult>;
    transcribeRemaining: (
      options: TranscribeRemainingOptions
    ) => Promise<TranscribeRemainingResult>;

    sendPngRenderRequest: (options: RenderSubtitlesOptions) => void;
    getDefaultExportVideoPath: (
      sourcePath: string
    ) => Promise<{ path: string }>;
    chooseExportVideoPath: (options: {
      sourcePath: string;
      currentPath?: string;
    }) => Promise<{ path?: string; canceled?: boolean }>;
    onPngRenderResult: (
      callback: (result: ExposedRenderResult) => void
    ) => () => void;

    processUrl: (options: ProcessUrlOptions) => Promise<ProcessUrlResult>;
    discoverWebVideo: (
      options: DiscoverWebVideoOptions
    ) => Promise<DiscoverWebVideoResult>;
    releaseWebVideoDiscovery: (discoveryId: string) => Promise<void>;
    acceptProcessedUrl: (
      operationId: string
    ) => Promise<ProcessUrlPendingResultAction>;
    discardProcessedUrl: (
      operationId: string
    ) => Promise<ProcessUrlPendingResultAction>;
    cleanupAcceptedProcessedUrl: (
      options: CleanupAcceptedProcessedUrlOptions
    ) => Promise<ProcessUrlPendingResultAction>;
    downloadFolder: (
      request: DownloadFolderRequest
    ) => Promise<DownloadFolderResult>;
    onDownloadFoldersChanged: (callback: () => void) => () => void;
    onPrivateLibraryPurge: (
      callback: (payload: {
        id: string;
        paths: string[];
        sourceUrl?: string;
      }) => Promise<void>
    ) => () => void;
    mutateVideoSuggestionDownloadHistory: (
      request: VideoSuggestionDownloadHistoryMutationRequest
    ) => Promise<VideoSuggestionDownloadHistoryMutationResult>;
    setMountedUrlDownloadLibraryPaths: (
      options: SetMountedUrlDownloadLibraryPathsOptions
    ) => Promise<{ success: boolean; error?: string }>;
    onProcessUrlProgress: (callback: UrlProgressCallback | null) => () => void;
    suggestVideos: (
      request: VideoSuggestionChatRequest
    ) => Promise<VideoSuggestionChatResult>;
    youtubeQuickSearch: (request: {
      query: string;
      maxResults?: number;
      recency?: VideoSuggestionRecency;
    }) => Promise<{
      success: boolean;
      results?: VideoSuggestionResultItem[];
      error?: string;
    }>;
    onVideoSuggestionProgress: (
      callback: (progress: VideoSuggestionProgress) => void
    ) => () => void;

    cancelOperation: (operationId: string) => Promise<CancelOperationResult>;

    ping: () => Promise<string>;
    showMessage: (
      message: string,
      options?: { type?: 'info' | 'warning' | 'error' }
    ) => Promise<void>;
    getLocaleUrl: (lang: string) => Promise<string>;
    getLanguagePreference: () => Promise<string>;
    setLanguagePreference: (
      lang: string
    ) => Promise<{ success: boolean; error?: string }>;
    listRunningSubtitleJobs: () => {
      records: import('@shared/helpers/running-subtitle-jobs').RunningJobRecord[];
      session: string;
    };
    applyRunningSubtitleJobOp: (
      op: import('@shared/helpers/running-subtitle-jobs').RunningJobOp
    ) => {
      records: import('@shared/helpers/running-subtitle-jobs').RunningJobRecord[];
      session: string;
    };
    getSubtitleTargetLanguage: () => Promise<string>;
    setSubtitleTargetLanguage: (
      lang: string
    ) => Promise<{ success: boolean; error?: string }>;

    sendFindInPage: (options: {
      text: string;
      findNext?: boolean;
      forward?: boolean;
      matchCase?: boolean;
    }) => void;
    sendStopFind: () => void;
    onShowFindBar: (callback: () => void) => () => void;
    onFindResults: (
      callback: (results: {
        matches: number;
        activeMatchOrdinal: number;
        finalUpdate: boolean;
      }) => void
    ) => () => void;

    createCheckoutSession: (
      packId: CreditPackId,
      placement?: PurchasePlacement,
      /** Packs in this one payment; more than one only for the $1 pack. */
      quantity?: number
    ) => Promise<string | null>;
    createByoUnlockSession: () => Promise<void>;
    abandonCheckoutSession: () => Promise<void>;
    trackPurchaseEvent: (
      event: PurchaseFunnelEvent,
      context?: {
        packId?: CreditPackId;
        placement?: PurchasePlacement;
        failureReason?: PurchaseFailureReason;
      }
    ) => Promise<{ success: boolean; error?: string }>;
    trackHandoffEvent: (
      event: HandoffFunnelEvent | FreePreviewDismissReasonEvent
    ) => Promise<{ success: boolean; error?: string }>;
    onHeartbeatPing: (callback: () => void) => (() => void) | undefined;
    getAnalyticsPrivacy: () => Promise<AnalyticsPrivacyState>;
    setAnalyticsPrivacy: (enabled: boolean) => Promise<AnalyticsPrivacyState>;
    syncAnalyticsPrivacy: () => Promise<AnalyticsPrivacyState>;
    onAnalyticsPrivacyChanged: (
      callback: (state: AnalyticsPrivacyState) => void
    ) => () => void;
    getAgentControlEnabled: () => Promise<boolean>;
    setAgentControlEnabled: (
      enabled: boolean
    ) => Promise<{ success: boolean; enabled: boolean; error?: string }>;
    getAgentAllowedDirectories: () => Promise<string[]>;
    setAgentAllowedDirectories: (
      dirs: string[]
    ) => Promise<{ success: boolean; error?: string }>;
    addAgentAllowedDirectory: (
      dir: string
    ) => Promise<{ success: boolean; error?: string }>;
    removeAgentAllowedDirectory: (
      dir: string
    ) => Promise<{ success: boolean; error?: string }>;
    getAgentSocketStatus: () => Promise<{
      running: boolean;
      connectedClients: number;
      serverName: 'translator';
      transport: 'stdio';
      launcherPath: string | null;
      restartRequired: true;
    }>;
    connectAgentMcpClient: (
      client: AgentMcpClientId
    ) => Promise<AgentMcpConnectResult>;
    getAgentRuntimeContext: () => Promise<Record<string, unknown>>;
    agentV2ProbeSource: (input: unknown) => Promise<Record<string, unknown>>;
    agentV2FetchSourceCaptions: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    agentV2InspectOutputDirectory: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    agentV2Doctor: (input: unknown) => Promise<Record<string, unknown>>;
    agentV2InspectMedia: (input: unknown) => Promise<Record<string, unknown>>;
    agentV2WriteTextOutput: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    agentV2TranscodeOutput: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    agentV2RenderPreview: (input: unknown) => Promise<Record<string, unknown>>;
    agentV2ReserveTemporaryOutput: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    agentV2ClaimTemporaryOutput: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    agentV2DeleteTemporaryOutput: (
      input: unknown
    ) => Promise<Record<string, unknown>>;
    onAgentV2TranscodeProgress: (
      callback: (progress: Record<string, unknown>) => void
    ) => () => void;
    checkAgentPathAllowed: (filePath: string) => Promise<boolean>;
    onAgentControlChanged: (
      callback: (payload: { enabled: boolean }) => void
    ) => () => void;
    showOpenDialog: (options: {
      properties?: Array<'openDirectory' | 'createDirectory'>;
      title?: string;
    }) => Promise<{ canceled: boolean; filePaths: string[] }>;
    onAgentBridgeRequest: (
      callback: (request: AgentBridgeRequest) => void
    ) => () => void;
    sendAgentBridgeResponse: (
      channel: string,
      response: { result?: unknown; error?: string }
    ) => void;
    reportAgentHistoryJobTerminal: (payload: {
      historyId: string;
      operationId: string;
      routeToken: string;
    }) => void;
    reportAgentMcpJobTerminal: (payload: {
      jobId: string;
      operationId: string;
      routeToken: string;
    }) => void;
    checkEncryptionAvailable: () => Promise<boolean>;
    getAllByoSettings: () => Promise<AllByoSettings>;
    resetCredits: () => Promise<{
      success: boolean;
      creditsAdded?: number;
      error?: string;
    }>;
    resetCreditsToZero: () => Promise<{
      success: boolean;
      error?: string;
    }>;
    isAdminMode: () => Promise<boolean>;
    getOpenAiApiKey: () => Promise<StoredApiKeySummary>;
    setOpenAiApiKey: (
      apiKey: string
    ) => Promise<{ success: boolean; error?: string }>;
    clearOpenAiApiKey: () => Promise<{ success: boolean; error?: string }>;
    validateOpenAiApiKey: (
      apiKey?: string
    ) => Promise<{ ok: boolean; error?: string }>;
    getByoProviderEnabled: () => Promise<boolean>;
    setByoProviderEnabled: (
      enabled: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    onCreditsUpdated: (
      callback: (payload: {
        creditBalance: number;
        hoursBalance: number;
        creditsPerHour?: number;
        authoritative?: boolean;
        offline?: boolean;
        checkoutSessionId?: string | null;
        monthlyFree?: MonthlyFreeCreditsInfo | null;
      }) => void
    ) => () => void;
    getCreditSnapshot: () => Promise<{
      creditBalance: number;
      hoursBalance: number;
      creditsPerHour: number;
      authoritative: boolean;
      offline?: boolean;
      checkoutSessionId?: string | null;
      monthlyFree?: MonthlyFreeCreditsInfo | null;
    } | null>;
    refreshCreditSnapshot: (force?: boolean) => Promise<{
      creditBalance: number;
      hoursBalance: number;
      creditsPerHour: number;
      authoritative: boolean;
      offline?: boolean;
      checkoutSessionId?: string | null;
      monthlyFree?: MonthlyFreeCreditsInfo | null;
    } | null>;
    createCreditTransferCode: () => Promise<CreditTransferCodeResult>;
    redeemCreditTransfer: (code: string) => Promise<CreditTransferRedeemResult>;
    getCreditHistorySummary: () => Promise<CreditHistorySummary | null>;
    onCheckoutPending: (
      callback: (info?: CheckoutTransitionInfo) => void
    ) => () => void;
    onCheckoutConfirmed: (
      callback: (info?: CheckoutTransitionInfo) => void
    ) => () => void;
    onCheckoutUnresolved: (
      callback: (info?: CheckoutTransitionInfo) => void
    ) => () => void;
    onCheckoutCancelled: (callback: () => void) => () => void;
    getEntitlements: () => Promise<EntitlementsSnapshot>;
    refreshEntitlements: () => Promise<EntitlementsSnapshot>;
    onEntitlementsUpdated: (
      callback: (snapshot: EntitlementsSnapshot) => void
    ) => () => void;
    onEntitlementsError: (
      callback: (payload: { message: string }) => void
    ) => () => void;
    onByoUnlockPending: (callback: () => void) => () => void;
    onByoUnlockConfirmed: (
      callback: (snapshot: EntitlementsSnapshot) => void
    ) => () => void;
    onByoUnlockCancelled: (callback: () => void) => () => void;
    onByoUnlockUnresolved: (callback: () => void) => () => void;
    onByoUnlockError: (
      callback: (payload: { message?: string }) => void
    ) => () => void;
    onOpenAiApiKeyChanged: (
      callback: (payload: { hasKey: boolean }) => void
    ) => () => void;

    // Anthropic API key methods
    getAnthropicApiKey: () => Promise<StoredApiKeySummary>;
    setAnthropicApiKey: (
      apiKey: string
    ) => Promise<{ success: boolean; error?: string }>;
    clearAnthropicApiKey: () => Promise<{ success: boolean; error?: string }>;
    validateAnthropicApiKey: (
      apiKey?: string
    ) => Promise<{ ok: boolean; error?: string }>;
    getByoAnthropicEnabled: () => Promise<boolean>;
    setByoAnthropicEnabled: (
      enabled: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    onAnthropicApiKeyChanged: (
      callback: (payload: { hasKey: boolean }) => void
    ) => () => void;

    // Gemini API key methods
    getGeminiApiKey: () => Promise<StoredApiKeySummary>;
    setGeminiApiKey: (
      apiKey: string
    ) => Promise<{ success: boolean; error?: string }>;
    clearGeminiApiKey: () => Promise<{ success: boolean; error?: string }>;
    validateGeminiApiKey: (
      apiKey?: string
    ) => Promise<{ ok: boolean; error?: string }>;
    getByoGeminiEnabled: () => Promise<boolean>;
    setByoGeminiEnabled: (
      enabled: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    onGeminiApiKeyChanged: (
      callback: (payload: { hasKey: boolean }) => void
    ) => () => void;

    // ElevenLabs API key methods
    getElevenLabsApiKey: () => Promise<StoredApiKeySummary>;
    setElevenLabsApiKey: (
      apiKey: string
    ) => Promise<{ success: boolean; error?: string }>;
    clearElevenLabsApiKey: () => Promise<{ success: boolean; error?: string }>;
    validateElevenLabsApiKey: (
      apiKey?: string
    ) => Promise<{ ok: boolean; error?: string }>;
    getByoElevenLabsEnabled: () => Promise<boolean>;
    setByoElevenLabsEnabled: (
      enabled: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    onElevenLabsApiKeyChanged: (
      callback: (payload: { hasKey: boolean }) => void
    ) => () => void;

    // Global API-key mode
    getApiKeyModeEnabled: () => Promise<boolean>;
    setApiKeyModeEnabled: (
      enabled: boolean
    ) => Promise<{ success: boolean; error?: string }>;

    // Claude translation/review preferences
    getPreferClaudeTranslation: () => Promise<boolean>;
    setPreferClaudeTranslation: (
      prefer: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    getPreferClaudeReview: () => Promise<boolean>;
    setPreferClaudeReview: (
      prefer: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    getPreferClaudeSummary: () => Promise<boolean>;
    setPreferClaudeSummary: (
      prefer: boolean
    ) => Promise<{ success: boolean; error?: string }>;
    getPreferredTranslationProvider: () => Promise<ByoTextProviderPreference>;
    setPreferredTranslationProvider: (
      provider: ByoTextProviderPreference
    ) => Promise<{ success: boolean; error?: string }>;
    getPreferredReviewProvider: () => Promise<ByoTextProviderPreference>;
    setPreferredReviewProvider: (
      provider: ByoTextProviderPreference
    ) => Promise<{ success: boolean; error?: string }>;
    getPreferredSummaryProvider: () => Promise<ByoTextProviderPreference>;
    setPreferredSummaryProvider: (
      provider: ByoTextProviderPreference
    ) => Promise<{ success: boolean; error?: string }>;
    getByoGeminiDraftModel: () => Promise<ByoGeminiDraftModel>;
    setByoGeminiDraftModel: (
      model: ByoGeminiDraftModel
    ) => Promise<{ success: boolean; error?: string }>;
    getByoGeminiReviewModel: () => Promise<ByoGeminiReviewModel>;
    setByoGeminiReviewModel: (
      model: ByoGeminiReviewModel
    ) => Promise<{ success: boolean; error?: string }>;
    getByoGeminiSummaryModel: () => Promise<ByoGeminiSummaryModel>;
    setByoGeminiSummaryModel: (
      model: ByoGeminiSummaryModel
    ) => Promise<{ success: boolean; error?: string }>;
    getStage5VideoSuggestionMode: () => Promise<Stage5VideoSuggestionMode>;
    setStage5VideoSuggestionMode: (
      mode: Stage5VideoSuggestionMode
    ) => Promise<{ success: boolean; error?: string }>;
    getByoVideoSuggestionModel: () => Promise<ByoVideoSuggestionModel>;
    setByoVideoSuggestionModel: (
      model: ByoVideoSuggestionModel
    ) => Promise<{ success: boolean; error?: string }>;
    getVideoSuggestionModelPreference: () => Promise<VideoSuggestionModelPreference>;
    setVideoSuggestionModelPreference: (
      model: VideoSuggestionModelPreference
    ) => Promise<{ success: boolean; error?: string }>;
    getVideoSuggestionTargetCountry: () => Promise<string>;
    setVideoSuggestionTargetCountry: (
      country: string
    ) => Promise<{ success: boolean; error?: string }>;
    getVideoSuggestionRecency: () => Promise<VideoSuggestionRecency>;
    setVideoSuggestionRecency: (
      recency: VideoSuggestionRecency
    ) => Promise<{ success: boolean; error?: string }>;
    getVideoSuggestionPreferenceTopic: () => Promise<string>;
    setVideoSuggestionPreferenceTopic: (
      value: string
    ) => Promise<{ success: boolean; error?: string }>;
    onDeepLinkOpenVideoUrl?: (callback: (url: string) => void) => () => void;
    openDeepLinkVideoInNewTab?: (url: string) => Promise<boolean>;

    // Provider preferences
    getPreferredTranscriptionProvider: () => Promise<'elevenlabs' | 'stage5'>;
    setPreferredTranscriptionProvider: (
      provider: 'elevenlabs' | 'stage5'
    ) => Promise<{ success: boolean; error?: string }>;
    getPreferredDubbingProvider: () => Promise<'elevenlabs' | 'stage5'>;
    setPreferredDubbingProvider: (
      provider: 'elevenlabs' | 'stage5'
    ) => Promise<{ success: boolean; error?: string }>;

    // Stage5 dubbing TTS provider
    getStage5DubbingTtsProvider: () => Promise<'elevenlabs'>;
    setStage5DubbingTtsProvider: (
      provider: 'elevenlabs'
    ) => Promise<{ success: boolean; error?: string }>;

    // System info
    getSystemInfo: () => Promise<{
      platform: string;
      arch: string;
      release?: string;
      cpu?: string;
      isAppleSilicon?: boolean;
    }>;
    getErrorReportContext: () => Promise<ErrorReportContext>;

    connectCookiesForUrl: (
      url: string,
      context?: 'download_recovery' | 'settings'
    ) => Promise<{
      success: boolean;
      cookiesWritten: number;
      cancelled: boolean;
      error?: string;
    }>;
    getCookiesStatusForUrl: (url: string) => Promise<{
      count: number;
      hasYouTubeAuth: boolean;
    }>;
    clearCookiesForUrl: (url: string) => Promise<void>;

    // App log
    onAppLog: (callback: (payload: any) => void) => () => void;

    // Transcript summary
    generateTranscriptSummary: (
      options: TranscriptSummaryRequest
    ) => Promise<TranscriptSummaryResult>;
    onTranscriptSummaryProgress: (
      callback: (progress: TranscriptSummaryProgress) => void
    ) => () => void;

    // Highlight clip
    cutHighlightClip: (
      options: CutHighlightClipRequest
    ) => Promise<CutHighlightClipResult>;
    onHighlightCutProgress: (
      callback: (progress: HighlightCutProgress) => void
    ) => () => void;

    // Combined highlights
    cutCombinedHighlights: (
      options: CutCombinedHighlightsRequest
    ) => Promise<CutCombinedHighlightsResult>;
    onCombinedHighlightCutProgress: (
      callback: (progress: CombinedHighlightCutProgress) => void
    ) => () => void;

    // Update System
    updateCheck: () => Promise<{ available: boolean; version?: string }>;
    updateDownload: () => Promise<void>;
    updateInstall: () => Promise<void>;
    /** Damaged-store resets to tell the user about (once per launch). */
    takeStartupNotices: () => Promise<
      Array<'settingsReset' | 'deviceIdReplaced'>
    >;
    updateGetPostInstallNotice: () => Promise<PostInstallUpdateNotice | null>;
    updateClearPostInstallNotice: (version?: string) => Promise<void>;
    updateGetRequiredNotice: () => Promise<UpdateRequiredNotice | null>;
    onUpdateAvailable: (callback: (info: any) => void) => () => void;
    onUpdateProgress: (callback: (percent: number) => void) => () => void;
    onUpdateDownloaded: (callback: () => void) => () => void;
    onUpdateError: (callback: (msg: string) => void) => () => void;
    onUpdateRequired: (
      callback: (payload: UpdateRequiredNotice) => void
    ) => () => void;
  }

  declare global {
    interface Window {
      electron: ElectronAPI;
      fileApi: {
        readText: (p: string) => Promise<string>;
        writeText: (p: string, data: string) => Promise<void>;
        getPathForFile: (file: File) => string;
        fileExists: (p: string) => Promise<boolean>;
      };
      appShell: {
        openExternal: (url: string) => Promise<void>;
        openPath: (path: string) => Promise<string>;
        showItemInFolder: (path: string) => void;
      };
      env: {
        isPackaged: boolean;
        /** The running app version, e.g. "1.27.0". */
        appVersion: string;
        agentMode: boolean;
      };
      translatorAgent?: {
        mcpContext: () => Promise<Record<string, unknown>>;
        mcpDoctor: (input?: {
          checkNetwork?: boolean;
        }) => Promise<Record<string, unknown>>;
        probeSource: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        fetchSourceCaptions: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        inspectOutputDirectory: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        inspectMedia: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        writeAgentOutputText: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        applyTranslationSession: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        startPresetRender: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        renderPreview: (
          input?: Record<string, unknown>
        ) => Promise<Record<string, unknown>>;
        status: (input?: {
          historyId?: string;
        }) => Promise<Record<string, unknown>>;
        navigationSnapshot: () => Promise<Record<string, unknown>>;
        navigate: (input?: {
          destination?:
            | 'home'
            | 'create'
            | 'video-search'
            | 'downloads'
            | 'channels'
            | 'editor'
            | 'settings'
            | 'settings-credits'
            | 'settings-quality'
            | 'settings-provider'
            | 'settings-byo'
            | 'settings-api-keys';
        }) => Promise<Record<string, unknown>>;
        openExternalWebPage: (input?: {
          url?: string;
        }) => Promise<Record<string, unknown>>;
        openCreditCheckout: (input?: {
          pack?: 'MICRO' | 'STARTER' | 'STANDARD' | 'PRO';
        }) => Promise<Record<string, unknown>>;
        showSettings: (input?: {
          open?: boolean;
        }) => Promise<Record<string, unknown>>;
        settingsSnapshot: () => Promise<Record<string, unknown>>;
        updateSettings: (input?: {
          qualityTranslation?: boolean;
          reviewProvider?: 'openai' | 'anthropic';
          summaryQuality?: 'standard' | 'high';
          summaryProvider?: 'openai' | 'anthropic';
          /** Dubbing is ElevenLabs-only; legacy 'openai' is treated as 'elevenlabs'. */
          stage5DubbingTtsProvider?: 'openai' | 'elevenlabs';
          stage5VideoSuggestionMode?: 'standard' | 'high';
          dubVoice?: string;
          dubAmbientMix?: number;
          apiKeyMode?: boolean;
          translationDraftProvider?: 'openai' | 'anthropic';
          byoVideoSuggestionModel?:
            | 'gpt-6.1-sol'
            | 'gpt-5.5'
            | 'claude-sonnet-5-5'
            | 'claude-opus-5-5';
          /** Legacy 'openai' is treated as 'elevenlabs' (Whisper is retired). */
          transcriptionProvider?: 'stage5' | 'openai' | 'elevenlabs';
          /** Legacy 'openai' is treated as 'elevenlabs' (OpenAI TTS is retired). */
          dubbingProvider?: 'stage5' | 'openai' | 'elevenlabs';
          openAiEnabled?: boolean;
          anthropicEnabled?: boolean;
          elevenLabsEnabled?: boolean;
        }) => Promise<Record<string, unknown>>;
        storeProviderKey: (input?: {
          provider?: 'openai' | 'anthropic' | 'elevenlabs';
          apiKey?: string;
          validate?: boolean;
        }) => Promise<Record<string, unknown>>;
        clearProviderKey: (input?: {
          provider?: 'openai' | 'anthropic' | 'elevenlabs';
          confirm?: string;
        }) => Promise<Record<string, unknown>>;
        openVideo: (input?: {
          path?: string;
          replaceSubtitles?: 'fail' | 'discard' | 'save';
        }) => Promise<Record<string, unknown>>;
        mountSubtitles: (input?: {
          path?: string;
          replaceSubtitles?: 'fail' | 'discard' | 'save';
        }) => Promise<Record<string, unknown>>;
        setDisplayMode: (input?: {
          mode?: SubtitleDisplayMode;
        }) => Promise<Record<string, unknown>>;
        setSubtitleStyle: (input?: {
          style?: string;
          baseFontSizePx?: number;
          typeface?: 'sans' | 'classic' | 'serif' | 'display';
        }) => Promise<Record<string, unknown>>;
        showDownloadHistory: () => Promise<Record<string, unknown>>;
        listDownloadHistory: (input?: {
          query?: string;
          availability?: 'all' | 'local' | 'missing';
          limit?: number;
        }) => Promise<Record<string, unknown>>;
        openDownloadHistoryItem: (input?: {
          id?: string;
          replaceSubtitles?: 'fail' | 'discard' | 'save';
        }) => Promise<Record<string, unknown>>;
        redownloadHistoryItem: (input?: {
          id?: string;
          quality?: VideoQuality;
          replaceSubtitles?: 'fail' | 'discard' | 'save';
        }) => Promise<Record<string, unknown>>;
        youtubeSearch: (input?: {
          query?: string;
          maxResults?: number;
          recency?: string;
        }) => Promise<Record<string, unknown>>;
        searchVideos: (input?: {
          prompt?: string;
          preferredLanguage?: string;
          targetCountry?: string;
          recency?: VideoSuggestionRecency;
          includeDownloadHistory?: boolean;
          includeWatchedChannels?: boolean;
        }) => Promise<Record<string, unknown>>;
        searchMoreVideos: () => Promise<Record<string, unknown>>;
        videoSearchStatus: () => Promise<Record<string, unknown>>;
        cancelVideoSearch: () => Promise<Record<string, unknown>>;
        startSuggestedVideoBatch: (input?: {
          ids?: string[];
          quality?: VideoQuality;
        }) => Promise<Record<string, unknown>>;
        cancelSuggestedVideoBatch: () => Promise<Record<string, unknown>>;
        suggestedVideoBatchStatus: () => Promise<Record<string, unknown>>;
        startVideoDownload: (input?: {
          url?: string;
          quality?: VideoQuality;
          replaceSubtitles?: 'fail' | 'discard' | 'save';
        }) => Promise<Record<string, unknown>>;
        startTranscription: (input?: {
          replaceSubtitles?: 'fail' | 'discard' | 'save';
          historyId?: string;
          operationId?: string;
          sourceVideoPath?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        startTranslation: (input?: {
          targetLanguage?: string;
          historyId?: string;
          operationId?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        startDubbing: (input?: {
          targetLanguage?: string;
          voice?: string;
          translateIfNeeded?: boolean;
          operationId?: string;
          sourceVideoPath?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        highlightsSnapshot: () => Promise<Record<string, unknown>>;
        setHighlights: (input: {
          snapshotId: string;
          highlights: Array<{
            id: string;
            title: string;
            startCueId: string;
            endCueId: string;
            description?: string;
            reason?: string;
          }>;
        }) => Promise<Record<string, unknown>>;
        startHighlightRender: (input: {
          snapshotId: string;
          highlightIds: string[];
          aspectMode?: 'vertical_fit' | 'vertical_reframe' | 'original';
          outputPath?: string;
          operationId?: string;
        }) => Promise<Record<string, unknown>>;
        startSummary: (input?: {
          targetLanguage?: string;
          effortLevel?: SummaryEffortLevel;
          includeHighlights?: boolean;
          operationId?: string;
          sourceVideoPath?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        startCueTranslation: (input?: {
          id?: string;
          targetLanguage?: string;
          operationId?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        startCueTranscription: (input?: {
          id?: string;
          operationId?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        startMerge: (input?: {
          outputPath?: string;
          overwrite?: boolean;
          historyId?: string;
          operationId?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        startMediaWorkflow: (input?: {
          url?: string;
          path?: string;
          quality?: VideoQuality;
          runTo?: 'download' | 'transcribe' | 'summary' | 'translate' | 'dub';
          targetLanguage?: string;
          summaryEffortLevel?: SummaryEffortLevel;
          includeHighlights?: boolean;
          voice?: string;
          replaceSubtitles?: 'fail' | 'discard' | 'save';
          operationId?: string;
          sourceBinding?: unknown;
        }) => Promise<Record<string, unknown>>;
        processingStatus: (input?: {
          historyId?: string;
          operationId?: string;
        }) => Promise<Record<string, unknown>>;
        cancelProcessing: (input?: {
          historyId?: string;
          operationId?: string;
        }) => Promise<Record<string, unknown>>;
        subtitlesBatch: (input?: {
          offset?: number;
          limit?: number;
          historyId?: string;
        }) => Promise<Record<string, unknown>>;
        updateSubtitles: (input?: {
          updates?: Array<{
            id?: string;
            original?: string;
            translation?: string;
            start?: number;
            end?: number;
          }>;
        }) => Promise<Record<string, unknown>>;
        mutateSubtitles: (input?: {
          operation?: 'insert_after' | 'remove' | 'shift' | 'shift_all';
          id?: string;
          seconds?: number;
          confirm?: string;
        }) => Promise<Record<string, unknown>>;
        exportSubtitles: (input?: {
          path?: string;
          mode?: SubtitleDisplayMode;
          overwrite?: boolean;
          historyId?: string;
        }) => Promise<Record<string, unknown>>;
      };
    }
  }
}
