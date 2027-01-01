export type BookFormat =
  | 'epub'
  | 'pdf'
  | 'mobi'
  | 'azw3'
  | 'fb2'
  | 'txt'
  | 'cbz'
  | 'cbr'
  | 'cb7'
  | 'imgdir'
  | 'image';

export type ImageSubfolderMode = 'chapters' | 'separate_books';

export interface FolderImageInspection {
  folderUri: string;
  displayName: string;
  hasImages: boolean;
  hasImageSubfolders: boolean;
  imageSubfolderNames: string[];
  totalImages: number;
  totalRegularBooks: number;
}

export type MediaType = 'book' | 'comic' | 'manga';
export type LayoutType = 'reflowable' | 'fixed' | 'comic';
export type ReadStatus = 'unread' | 'reading' | 'finished';
export type LibrarySortBy = 'recent' | 'added' | 'title' | 'author' | 'progress';
export type SortDir = 'asc' | 'desc';
export type LibraryViewMode = 'grid' | 'list';
export type CoverSize = 'thumb' | 'detail';

export interface WatchedFolderRecord {
  id: string;
  displayName: string;
  platformUri: string;
  hasBookmark: boolean;
  includeSubdirs: boolean;
  lastScannedAt: number | null;
  status: 'ok' | 'permission_lost' | 'missing';
  createdAt: number;
  bookCount: number;
}

export interface FolderEntry {
  uri: string;
  fileName: string;
  extension: string;
  size: number;
  modifiedAt: number | null;
  supported: boolean;
}

export interface FolderScanResult {
  folder: WatchedFolderRecord;
  totalFiles: number;
  supportedFiles: number;
  sampleEntries: FolderEntry[];
  elapsedMs: number;
}

export interface BookSourceRecord {
  id: string;
  title: string;
  format: BookFormat;
  mediaType: MediaType;
  layoutType: LayoutType;
  sourceUri: string;
  fileName: string;
  fileSize: number;
  contentHash: string;
  coverHash: string | null;
  isInternalCopy: boolean;
}

export interface BookItem {
  id: string;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: number | null;
  publisher: string | null;
  language: string | null;
  description: string | null;
  isbn: string | null;
  publishedYear: number | null;
  format: BookFormat;
  mediaType: MediaType;
  layoutType: LayoutType;
  fileName: string;
  fileSize: number;
  fileStatus: 'available' | 'missing' | 'drm_unsupported' | 'corrupted';
  sourceUri: string;
  isInternalCopy: boolean;
  coverHash: string | null;
  coverRatio: number | null;
  pageCount: number | null;
  isFavorite: boolean;
  readStatus: ReadStatus;
  progressPct: number;
  addedAt: number;
  lastOpenedAt: number | null;
  finishedAt: number | null;
  metadataEdited?: boolean;
}

export interface LibraryQuery {
  search?: string;
  mediaType?: MediaType;
  readStatus?: ReadStatus;
  onlyFavorites?: boolean;
  collectionId?: string;
  sortBy?: LibrarySortBy;
  sortDir?: SortDir;
  limit?: number;
  offset?: number;
}

export interface LibraryPage {
  items: BookItem[];
  total: number;
  offset: number;
  limit: number;
}

export interface HomeSummary {
  continueReading: BookItem[];
  recentlyAdded: BookItem[];
  favorites: BookItem[];
  totalCount: number;
}

export interface CollectionWithCount {
  id: string;
  name: string;
  description: string | null;
  colorToken: string | null;
  sortOrder: number;
  bookCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ImportRunRecord {
  id: string;
  startedAt: number;
  finishedAt: number | null;
  sourceLabel: string;
  addedCount: number;
  skippedCount: number;
  errorCount: number;
}

export interface ImportItemRecord {
  id: string;
  runId: string;
  fileName: string;
  sourceUri: string;
  outcome: 'added' | 'duplicate' | 'unsupported' | 'drm' | 'error';
  reasonCode: string | null;
  detailMessage: string | null;
  bookId: string | null;
  createdAt: number;
}

export interface ImportProgressEvent {
  runId: string;
  current: number;
  total: number;
  currentFile: string;
  added: number;
  skipped: number;
  errors: number;
  done: boolean;
  cancelled: boolean;
}

export interface ImportSummary {
  runId: string;
  sourceLabel: string;
  added: number;
  relinked: number;
  skipped: number;
  errors: number;
  missingMarked: number;
  cancelled: boolean;
  folder: WatchedFolderRecord | null;
}

export interface ReprocessSummary {
  totalChecked: number;
  metadataUpdated: number;
  coversGenerated: number;
  errors: number;
}

export interface CustomThemeColors {
  bg: string;
  text: string;
  accent: string;
}

export type ReaderFlowMode = 'paginated' | 'scrolled';
export type ReaderFontFamily = 'literata' | 'inter' | 'georgia' | 'system';
export type ReaderMarginSize = 'small' | 'medium' | 'large';
export type ReaderTextAlign = 'left' | 'justify';
export type ComicFitMode = 'height' | 'width' | 'original';

export type DictionaryPairId = 'pt-en' | 'pt-es' | 'en-pt' | 'en-es' | 'es-pt' | 'es-en';

export interface ReaderPreferences {
  flowMode: ReaderFlowMode;
  pageTurnAnimation: boolean;
  fontFamily: ReaderFontFamily;
  fontSizePx: number;
  fontWeight: number;
  lineHeight: number;
  marginSize: ReaderMarginSize;
  textAlign: ReaderTextAlign;
  defaultMangaRtl: boolean;
  brightness: number;
  useSystemBrightness: boolean;
  lightTemperature: number;
  pagesLoadedAtOnce: 1 | 2 | 3 | 4 | 5;
}

export type ReadingOrientation = 'horizontal' | 'vertical';

export interface PerBookReaderPrefs {
  rtl?: boolean;
  doublePage?: boolean;
  fitMode?: ComicFitMode;
  zoom?: number;
  flowMode?: ReaderFlowMode;
  readingOrientation?: ReadingOrientation;
  dictionaryPair?: DictionaryPairId;
}

export interface SavedAppearancePreset {
  id: string;
  name: string;
  themeId: 'light' | 'cream' | 'dark' | 'oled' | 'custom';
  customTheme: CustomThemeColors;
  readerPrefs: ReaderPreferences;
  createdAt: number;
}

export interface AppSettings {
  onboardingCompleted: boolean;
  themeId: 'light' | 'cream' | 'dark' | 'oled' | 'custom';
  customTheme: CustomThemeColors;
  locale: 'pt-BR';
  libraryViewMode: LibraryViewMode;
  sidebarCollapsed: boolean;
  readerPrefs: ReaderPreferences;
  savedAppearances?: SavedAppearancePreset[];
  activeAppearanceId?: string | null;
}

export interface ReadingProgressRecord {
  bookId: string;
  locatorType: 'cfi' | 'pdf_page' | 'comic_page' | 'txt_offset';
  locatorValue: string;
  chapterTitle: string | null;
  currentPage: number | null;
  totalPages: number | null;
  percentage: number;
  readingTimeSec: number;
  updatedAt: number;
}

export interface SaveReadingProgressInput {
  bookId: string;
  locatorType: 'cfi' | 'pdf_page' | 'comic_page' | 'txt_offset';
  locatorValue: string;
  chapterTitle: string | null;
  currentPage: number | null;
  totalPages: number | null;
  percentage: number;
  addReadingSeconds?: number;
}

export interface BookmarkRecord {
  id: string;
  bookId: string;
  locatorType: string;
  locatorValue: string;
  label: string | null;
  excerpt: string | null;
  pageNumber: number | null;
  percentage: number | null;
  createdAt: number;
}

export interface AddBookmarkInput {
  bookId: string;
  locatorType: string;
  locatorValue: string;
  label: string | null;
  excerpt: string | null;
  pageNumber: number | null;
  percentage: number | null;
}

export interface BookReviewRecord {
  bookId: string;
  rating: number | null;
  reviewText: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface BookDetails {
  book: BookItem;
  review: BookReviewRecord | null;
  progress: ReadingProgressRecord | null;
  bookmarks: BookmarkRecord[];
  annotationsCount: number;
  collectionIds: string[];
}

export interface TxtChapter {
  title: string;
  paragraphs: string[];
  inToc?: boolean;
}

export interface TxtDocument {
  encoding: string;
  chapters: TxtChapter[];
  hasToc?: boolean;
}

export type AnnotationKind = 'highlight' | 'note' | 'drawing';
export type HighlightColorId = 'amber' | 'sage' | 'sky' | 'rose' | 'lavender';

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AnnotationItem {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string | null;
  bookFormat: BookFormat;
  kind: AnnotationKind;
  color: string;
  locatorType: string;
  locatorValue: string;
  quoteExact: string | null;
  quotePrefix: string | null;
  quoteSuffix: string | null;
  noteText: string | null;
  drawingJson: string | null;
  rectsJson: string | null;
  chapterTitle: string | null;
  pageNumber: number | null;
  percentage: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AnnotationQuery {
  bookId?: string;
  kind?: AnnotationKind;
  color?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface CreateAnnotationInput {
  bookId: string;
  kind: AnnotationKind;
  color: string;
  locatorType: string;
  locatorValue: string;
  quoteExact?: string | null;
  quotePrefix?: string | null;
  quoteSuffix?: string | null;
  noteText?: string | null;
  drawingJson?: string | null;
  rectsJson?: string | null;
  chapterTitle?: string | null;
  pageNumber?: number | null;
  percentage?: number | null;
}

export interface UpdateAnnotationInput {
  id: string;
  color?: string;
  noteText?: string | null;
  drawingJson?: string | null;
  rectsJson?: string | null;
}

export interface ComicInfo {
  title: string | null;
  series: string | null;
  number: string | null;
  writer: string | null;
  isManga: boolean;
}

export interface ComicChapter {
  title: string;
  startPage: number;
  pageCount: number;
}

export interface ComicMetadata {
  format: string;
  pageCount: number;
  pageNames: string[];
  info: ComicInfo | null;
  chapters?: ComicChapter[];
}

export interface RegisteredBookResult {
  book: BookSourceRecord;
  wasDuplicate: boolean;
  comicMetadata: ComicMetadata | null;
}

export interface SystemDiagnostics {
  os: string;
  schemaVersion: number;
  journalMode: string;
  cacheDir: string;
  cacheBytes: number;
  persistentFolderStrategy: string;
}

export interface BackupFileWarning {
  bookId: string;
  fileName: string;
  reason: string;
}

export interface BackupExportSummary {
  outputPath: string;
  sizeBytes: number;
  includesBookFiles: boolean;
  booksCount: number;
  includedBooksCount: number;
  annotationsCount: number;
  coversCount: number;
  failedBooks?: BackupFileWarning[];
}

export interface BackupRestoreSummary {
  includesBookFiles: boolean;
  booksCount: number;
  booksFilesRestored: number;
  relinkedBooksCount: number;
  annotationsCount: number;
  coversRestored: number;
  missingBooksCount: number;
  skippedCorruptFiles?: number;
  warnings?: BackupFileWarning[];
  schemaVersion: number;
}

export interface DictionaryPairInfo {
  id: DictionaryPairId;
  sourceLang: 'pt' | 'en' | 'es';
  targetLang: 'pt' | 'en' | 'es';
  label: string;
  sourceName: string;
  license: string;
  licenseUrl: string;
  downloadUrl: string;
  estimatedEntries: number;
  estimatedSizeBytes: number;
  installed: boolean;
  installedEntries: number;
  installedSizeBytes: number;
  coverageNote: string | null;
}

export interface DictionarySense {
  gloss: string | null;
  translations: string[];
  examples: string[];
}

export interface DictionaryEntry {
  headword: string;
  ipa: string | null;
  pos: string | null;
  senses: DictionarySense[];
}

export interface DictionaryLookupResult {
  query: string;
  pair: DictionaryPairId;
  matchedLemma: string | null;
  viaReverse: boolean;
  reversePair: DictionaryPairId | null;
  sourceName: string;
  license: string;
  entries: DictionaryEntry[];
  pairInstalled: boolean;
}

export interface DictionaryLookupInput {
  word: string;
  pair: DictionaryPairId;
  bookId?: string | null;
  bookTitle?: string | null;
  recordHistory?: boolean;
}

export interface DictionaryHistoryItem {
  id: string;
  word: string;
  lemma: string | null;
  pair: DictionaryPairId;
  bookId: string | null;
  bookTitle: string | null;
  definitionPreview: string | null;
  lookedUpAt: number;
}

export interface DictionaryHistoryQuery {
  search?: string;
  bookId?: string;
  pair?: DictionaryPairId;
  limit?: number;
}

export interface DictionaryProgressEvent {
  pair: DictionaryPairId;
  stage: 'downloading' | 'indexing' | 'done' | 'error';
  percent: number;
  message: string;
}

export interface ReadingTableRecord {
  id: string;
  name: string;
  fieldsJson: string;
  sortOrder: number;
  rowCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ReadingTableRowRecord {
  id: string;
  tableId: string;
  bookId: string | null;
  rowOrder: number;
  valuesJson: string;
  editedFieldsJson: string;
  createdAt: number;
  updatedAt: number;
}

export interface ImportHistoryCandidate {
  bookId: string;
  title: string;
  mediaType: MediaType;
  readStatus: ReadStatus;
  progressPct: number;
  alreadyInTable: boolean;
}

export interface ImportHistoryResult {
  addedCount: number;
  skippedDuplicates: number;
  preservedEdited: number;
}
