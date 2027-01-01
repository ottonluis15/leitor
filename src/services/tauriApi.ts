import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AddBookmarkInput,
  AnnotationItem,
  AnnotationQuery,
  AppSettings,
  BackupExportSummary,
  BackupRestoreSummary,
  BookDetails,
  BookItem,
  BookReviewRecord,
  BookSourceRecord,
  BookmarkRecord,
  CollectionWithCount,
  ComicMetadata,
  CreateAnnotationInput,
  DictionaryHistoryItem,
  DictionaryHistoryQuery,
  DictionaryLookupInput,
  DictionaryLookupResult,
  DictionaryPairId,
  DictionaryPairInfo,
  DictionaryProgressEvent,
  FolderImageInspection,
  FolderScanResult,
  HomeSummary,
  ImageSubfolderMode,
  ImportHistoryCandidate,
  ImportHistoryResult,
  ImportItemRecord,
  ImportProgressEvent,
  ImportRunRecord,
  ImportSummary,
  LibraryPage,
  LibraryQuery,
  MediaType,
  ReadingProgressRecord,
  ReadingTableRecord,
  ReadingTableRowRecord,
  RegisteredBookResult,
  ReprocessSummary,
  SaveReadingProgressInput,
  SystemDiagnostics,
  TxtDocument,
  UpdateAnnotationInput,
  WatchedFolderRecord,
} from '@/types/domain';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const tauriApi = {
  // Biblioteca
  listBooks(query: LibraryQuery): Promise<LibraryPage> {
    return invoke<LibraryPage>('list_books', { query });
  },
  getHomeSummary(): Promise<HomeSummary> {
    return invoke<HomeSummary>('get_home_summary');
  },
  toggleFavorite(bookId: string): Promise<boolean> {
    return invoke<boolean>('toggle_favorite', { bookId });
  },
  updateBookMediaType(bookId: string, mediaType: MediaType): Promise<void> {
    return invoke<void>('update_book_media_type', { bookId, mediaType });
  },
  updateBookMetadata(bookId: string, title: string, author: string | null): Promise<BookItem> {
    return invoke<BookItem>('update_book_metadata', { bookId, title, author });
  },
  saveBookCover(bookId: string, imageBytes: number[]): Promise<BookItem> {
    return invoke<BookItem>('save_book_cover', { bookId, imageBytes });
  },
  listBooksMissingCovers(limit = 200): Promise<BookItem[]> {
    return invoke<BookItem[]>('list_books_missing_covers', { limit });
  },
  softDeleteBook(bookId: string): Promise<void> {
    return invoke<void>('soft_delete_book', { bookId });
  },
  restoreBook(bookId: string): Promise<void> {
    return invoke<void>('restore_book', { bookId });
  },
  relocateBookFile(bookId: string, newPath: string): Promise<BookItem> {
    return invoke<BookItem>('relocate_book_file', { bookId, newPath });
  },

  // Coleções
  listCollections(): Promise<CollectionWithCount[]> {
    return invoke<CollectionWithCount[]>('list_collections');
  },
  createCollection(name: string, description?: string): Promise<CollectionWithCount> {
    return invoke<CollectionWithCount>('create_collection', { name, description: description ?? null });
  },
  renameCollection(collectionId: string, name: string, description?: string): Promise<void> {
    return invoke<void>('rename_collection', {
      collectionId,
      name,
      description: description ?? null,
    });
  },
  deleteCollection(collectionId: string): Promise<void> {
    return invoke<void>('delete_collection', { collectionId });
  },
  addBookToCollection(collectionId: string, bookId: string): Promise<void> {
    return invoke<void>('add_book_to_collection', { collectionId, bookId });
  },
  removeBookFromCollection(collectionId: string, bookId: string): Promise<void> {
    return invoke<void>('remove_book_from_collection', { collectionId, bookId });
  },
  getBookCollections(bookId: string): Promise<string[]> {
    return invoke<string[]>('get_book_collections', { bookId });
  },

  // Importação e pastas monitoradas
  importFiles(paths: string[]): Promise<ImportSummary> {
    return invoke<ImportSummary>('import_files', { paths });
  },
  inspectFolderImageStructure(
    path: string,
    includeSubdirs: boolean,
    displayNameOverride?: string | null,
  ): Promise<FolderImageInspection> {
    return invoke<FolderImageInspection>('inspect_folder_image_structure', {
      path,
      includeSubdirs,
      displayNameOverride: displayNameOverride ?? null,
    });
  },
  pickFolderForImport(includeSubdirs: boolean): Promise<FolderImageInspection | null> {
    return invoke<FolderImageInspection | null>('pick_folder_for_import', { includeSubdirs });
  },
  importFolder(
    path: string,
    includeSubdirs: boolean,
    imageSubfolderMode?: ImageSubfolderMode,
    displayNameOverride?: string | null,
  ): Promise<ImportSummary> {
    return invoke<ImportSummary>('import_folder', {
      path,
      includeSubdirs,
      imageSubfolderMode: imageSubfolderMode ?? null,
      displayNameOverride: displayNameOverride ?? null,
    });
  },
  pickAndImportFolder(
    includeSubdirs: boolean,
    imageSubfolderMode?: ImageSubfolderMode,
  ): Promise<ImportSummary | null> {
    return invoke<ImportSummary | null>('pick_and_import_folder', {
      includeSubdirs,
      imageSubfolderMode: imageSubfolderMode ?? null,
    });
  },
  pickAndImportFiles(): Promise<ImportSummary | null> {
    return invoke<ImportSummary | null>('pick_and_import_files');
  },
  reprocessLibraryBooks(): Promise<ReprocessSummary> {
    return invoke<ReprocessSummary>('reprocess_library_books');
  },
  cancelImport(): Promise<void> {
    return invoke<void>('cancel_import');
  },
  listImportRuns(limit = 20): Promise<ImportRunRecord[]> {
    return invoke<ImportRunRecord[]>('list_import_runs', { limit });
  },
  getImportRunItems(runId: string): Promise<ImportItemRecord[]> {
    return invoke<ImportItemRecord[]>('get_import_run_items', { runId });
  },
  listWatchedFolders(): Promise<WatchedFolderRecord[]> {
    return invoke<WatchedFolderRecord[]>('list_watched_folders');
  },
  rescanWatchedFolder(folderId: string): Promise<ImportSummary> {
    return invoke<ImportSummary>('rescan_watched_folder', { folderId });
  },
  removeWatchedFolder(folderId: string): Promise<void> {
    return invoke<void>('remove_watched_folder', { folderId });
  },
  onImportProgress(handler: (event: ImportProgressEvent) => void): Promise<UnlistenFn> {
    return listen<ImportProgressEvent>('import://progress', (event) => handler(event.payload));
  },

  // Detalhes, avaliação e resenha
  getBookDetails(bookId: string): Promise<BookDetails> {
    return invoke<BookDetails>('get_book_details', { bookId });
  },
  saveBookReview(
    bookId: string,
    rating: number | null,
    reviewText: string | null,
  ): Promise<BookReviewRecord> {
    return invoke<BookReviewRecord>('save_book_review', { bookId, rating, reviewText });
  },

  // Leitor, progresso e marcadores
  getReadingProgress(bookId: string): Promise<ReadingProgressRecord | null> {
    return invoke<ReadingProgressRecord | null>('get_reading_progress', { bookId });
  },
  saveReadingProgress(input: SaveReadingProgressInput): Promise<ReadingProgressRecord> {
    return invoke<ReadingProgressRecord>('save_reading_progress', { input });
  },
  listBookmarks(bookId: string): Promise<BookmarkRecord[]> {
    return invoke<BookmarkRecord[]>('list_bookmarks', { bookId });
  },
  addBookmark(input: AddBookmarkInput): Promise<BookmarkRecord> {
    return invoke<BookmarkRecord>('add_bookmark', { input });
  },
  deleteBookmark(bookmarkId: string): Promise<void> {
    return invoke<void>('delete_bookmark', { bookmarkId });
  },
  getBookReaderPrefs(bookId: string): Promise<string | null> {
    return invoke<string | null>('get_book_reader_prefs', { bookId });
  },
  saveBookReaderPrefs(bookId: string, prefsJson: string): Promise<void> {
    return invoke<void>('save_book_reader_prefs', { bookId, prefsJson });
  },
  getComicMetadata(bookId: string): Promise<ComicMetadata> {
    return invoke<ComicMetadata>('get_comic_metadata', { bookId });
  },
  getEpubEntrySizes(bookId: string): Promise<Record<string, number>> {
    return invoke<Record<string, number>>('get_epub_entry_sizes', { bookId });
  },
  readTxtDocument(bookId: string): Promise<TxtDocument> {
    return invoke<TxtDocument>('read_txt_document', { bookId });
  },

  // Anotações e exportação Markdown
  listAnnotations(query: AnnotationQuery): Promise<AnnotationItem[]> {
    return invoke<AnnotationItem[]>('list_annotations', { query });
  },
  createAnnotation(input: CreateAnnotationInput): Promise<AnnotationItem> {
    return invoke<AnnotationItem>('create_annotation', { input });
  },
  updateAnnotation(input: UpdateAnnotationInput): Promise<AnnotationItem> {
    return invoke<AnnotationItem>('update_annotation', { input });
  },
  softDeleteAnnotation(id: string): Promise<void> {
    return invoke<void>('soft_delete_annotation', { id });
  },
  restoreAnnotation(id: string): Promise<void> {
    return invoke<void>('restore_annotation', { id });
  },
  exportAnnotationsMarkdown(query: AnnotationQuery, targetPath?: string): Promise<string> {
    return invoke<string>('export_annotations_markdown', {
      query,
      targetPath: targetPath ?? null,
    });
  },

  // Ajustes
  getAppSettings(): Promise<AppSettings> {
    return invoke<AppSettings>('get_app_settings');
  },
  saveAppSettings(settings: AppSettings): Promise<void> {
    return invoke<void>('save_app_settings', { settings });
  },

  // Backup e restauração (.zip)
  exportBackupZip(targetPath: string, includeBooks: boolean): Promise<BackupExportSummary> {
    return invoke<BackupExportSummary>('export_backup_zip', { targetPath, includeBooks });
  },
  restoreBackupZip(sourcePath: string): Promise<BackupRestoreSummary> {
    return invoke<BackupRestoreSummary>('restore_backup_zip', { sourcePath });
  },
  pickAndExportBackupZip(includeBooks: boolean): Promise<BackupExportSummary | null> {
    return invoke<BackupExportSummary | null>('pick_and_export_backup_zip', { includeBooks });
  },
  pickAndRestoreBackupZip(): Promise<BackupRestoreSummary | null> {
    return invoke<BackupRestoreSummary | null>('pick_and_restore_backup_zip');
  },

  // Dicionários offline (WikDict) e histórico
  listDictionaryPairs(): Promise<DictionaryPairInfo[]> {
    return invoke<DictionaryPairInfo[]>('list_dictionary_pairs');
  },
  downloadDictionary(pair: DictionaryPairId): Promise<DictionaryPairInfo> {
    return invoke<DictionaryPairInfo>('download_dictionary', { pair });
  },
  removeDictionaryPair(pair: DictionaryPairId): Promise<void> {
    return invoke<void>('remove_dictionary_pair', { pair });
  },
  lookupDictionaryWord(input: DictionaryLookupInput): Promise<DictionaryLookupResult> {
    return invoke<DictionaryLookupResult>('lookup_dictionary_word', { input });
  },
  listDictionaryHistory(query?: DictionaryHistoryQuery): Promise<DictionaryHistoryItem[]> {
    return invoke<DictionaryHistoryItem[]>('list_dictionary_history', { query: query ?? null });
  },
  deleteDictionaryHistoryItem(id: string): Promise<void> {
    return invoke<void>('delete_dictionary_history_item', { id });
  },
  clearDictionaryHistory(): Promise<number> {
    return invoke<number>('clear_dictionary_history');
  },
  onDictionaryProgress(handler: (event: DictionaryProgressEvent) => void): Promise<UnlistenFn> {
    return listen<DictionaryProgressEvent>('dictionary://progress', (event) => handler(event.payload));
  },

  // Tabelas de leitura
  listReadingTables(): Promise<ReadingTableRecord[]> {
    return invoke<ReadingTableRecord[]>('list_reading_tables');
  },
  ensureDefaultReadingTable(): Promise<ReadingTableRecord> {
    return invoke<ReadingTableRecord>('ensure_default_reading_table');
  },
  createReadingTable(name: string, fieldsJson?: string | null): Promise<ReadingTableRecord> {
    return invoke<ReadingTableRecord>('create_reading_table', {
      name,
      fieldsJson: fieldsJson ?? null,
    });
  },
  updateReadingTable(
    id: string,
    patch: { name?: string | null; fieldsJson?: string | null },
  ): Promise<ReadingTableRecord> {
    return invoke<ReadingTableRecord>('update_reading_table', {
      id,
      name: patch.name ?? null,
      fieldsJson: patch.fieldsJson ?? null,
    });
  },
  duplicateReadingTable(id: string, newName?: string | null): Promise<ReadingTableRecord> {
    return invoke<ReadingTableRecord>('duplicate_reading_table', {
      id,
      newName: newName ?? null,
    });
  },
  softDeleteReadingTable(id: string): Promise<void> {
    return invoke<void>('soft_delete_reading_table', { id });
  },
  restoreReadingTable(id: string): Promise<void> {
    return invoke<void>('restore_reading_table', { id });
  },
  listReadingTableRows(tableId: string): Promise<ReadingTableRowRecord[]> {
    return invoke<ReadingTableRowRecord[]>('list_reading_table_rows', { tableId });
  },
  createReadingTableRow(
    tableId: string,
    bookId: string | null,
    valuesJson: string,
  ): Promise<ReadingTableRowRecord> {
    return invoke<ReadingTableRowRecord>('create_reading_table_row', {
      tableId,
      bookId,
      valuesJson,
    });
  },
  updateReadingTableRow(
    rowId: string,
    valuesJson: string,
    editedFieldsJson?: string | null,
  ): Promise<ReadingTableRowRecord> {
    return invoke<ReadingTableRowRecord>('update_reading_table_row', {
      rowId,
      valuesJson,
      editedFieldsJson: editedFieldsJson ?? null,
    });
  },
  softDeleteReadingTableRow(rowId: string): Promise<void> {
    return invoke<void>('soft_delete_reading_table_row', { rowId });
  },
  restoreReadingTableRow(rowId: string): Promise<void> {
    return invoke<void>('restore_reading_table_row', { rowId });
  },
  listHistoryBooksForTable(tableId: string): Promise<ImportHistoryCandidate[]> {
    return invoke<ImportHistoryCandidate[]>('list_history_books_for_table', { tableId });
  },
  importHistoryBooksIntoTable(tableId: string, bookIds: string[]): Promise<ImportHistoryResult> {
    return invoke<ImportHistoryResult>('import_history_books_into_table', { tableId, bookIds });
  },

  // Diagnóstico e PoCs (Fase 0)
  getDiagnostics(): Promise<SystemDiagnostics> {
    return invoke<SystemDiagnostics>('poc_get_diagnostics');
  },
  registerFolder(path: string, includeSubdirs: boolean): Promise<FolderScanResult> {
    return invoke<FolderScanResult>('poc_register_folder', { path, includeSubdirs });
  },
  rescanFolder(folderId: string): Promise<FolderScanResult> {
    return invoke<FolderScanResult>('poc_rescan_folder', { folderId });
  },
  registerFile(path: string): Promise<RegisteredBookResult> {
    return invoke<RegisteredBookResult>('poc_register_file', { path });
  },
  createSecurityTestEpub(): Promise<BookSourceRecord> {
    return invoke<BookSourceRecord>('poc_create_security_test_epub');
  },
  sanitizePreview(html: string): Promise<string> {
    return invoke<string>('poc_sanitize_preview', { html });
  },
};
