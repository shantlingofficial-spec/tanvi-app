package com.vega

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.util.AtomicFile
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class AudioCacheBackupWorker(context: Context, parameters: WorkerParameters) :
    CoroutineWorker(context, parameters) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val preferences = preferences(applicationContext)
        val folderUri = preferences.getString(KEY_FOLDER_URI, null)
            ?: return@withContext Result.failure()
        val snapshotFile = File(applicationContext.filesDir, SNAPSHOT_FILE_NAME)
        if (!snapshotFile.isFile) return@withContext Result.failure()

        try {
            writeBackup(applicationContext, Uri.parse(folderUri), snapshotFile.readText(Charsets.UTF_8))
            markBackupSuccess(applicationContext)
            Result.success()
        } catch (error: Exception) {
            markBackupFailure(applicationContext, error)
            Result.failure()
        }
    }

    companion object {
        const val PERIODIC_WORK_NAME = "tanvi-audio-cache-backup-periodic"
        const val KEY_FOLDER_URI = "folder_uri"
        const val KEY_FREQUENCY = "frequency"
        const val KEY_LAST_BACKUP_AT = "last_backup_at"
        const val KEY_LAST_ERROR = "last_error"
        private const val PREFERENCES_NAME = "tanvi_audio_cache_backup"
        private const val SNAPSHOT_FILE_NAME = "audio-cache-backup-snapshot.json"
        private const val BACKUP_FILE_NAME = "TANVI-audio-cache-backup.json"

        fun preferences(context: Context) =
            context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)

        fun intervalMillis(frequency: String): Long? = when (frequency) {
            "daily" -> TimeUnit.DAYS.toMillis(1)
            "weekly" -> TimeUnit.DAYS.toMillis(7)
            "monthly" -> TimeUnit.DAYS.toMillis(30)
            else -> null
        }

        fun saveSnapshot(context: Context, snapshot: String) {
            val atomicFile = AtomicFile(File(context.filesDir, SNAPSHOT_FILE_NAME))
            val output = atomicFile.startWrite()
            try {
                output.write(snapshot.toByteArray(Charsets.UTF_8))
                atomicFile.finishWrite(output)
            } catch (error: Exception) {
                atomicFile.failWrite(output)
                throw error
            }
        }

        fun writeBackup(context: Context, treeUri: Uri, snapshot: String) {
            val resolver = context.contentResolver
            val treeDocumentId = DocumentsContract.getTreeDocumentId(treeUri)
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, treeDocumentId)
            var targetUri: Uri? = null
            val columns = arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            )
            resolver.query(childrenUri, columns, null, null, null)?.use { cursor ->
                val idColumn = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameColumn = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                while (cursor.moveToNext()) {
                    if (idColumn >= 0 && nameColumn >= 0 && cursor.getString(nameColumn) == BACKUP_FILE_NAME) {
                        targetUri = DocumentsContract.buildDocumentUriUsingTree(
                            treeUri,
                            cursor.getString(idColumn),
                        )
                        break
                    }
                }
            }

            if (targetUri == null) {
                val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocumentId)
                targetUri = DocumentsContract.createDocument(
                    resolver,
                    parentUri,
                    "application/json",
                    BACKUP_FILE_NAME,
                ) ?: error("The selected download folder did not accept the backup file.")
            }

            val output = resolver.openOutputStream(targetUri!!, "wt")
                ?: error("The selected download folder could not open the backup file.")
            output.use { it.write(snapshot.toByteArray(Charsets.UTF_8)) }
        }

        fun schedule(context: Context, intervalMillis: Long) {
            val request = PeriodicWorkRequestBuilder<AudioCacheBackupWorker>(
                intervalMillis,
                TimeUnit.MILLISECONDS,
            ).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request,
            )
        }

        fun markBackupSuccess(context: Context) {
            preferences(context).edit()
                .putLong(KEY_LAST_BACKUP_AT, System.currentTimeMillis())
                .remove(KEY_LAST_ERROR)
                .apply()
        }

        fun markBackupFailure(context: Context, error: Exception) {
            preferences(context).edit()
                .putString(KEY_LAST_ERROR, (error.message ?: "Backup failed").take(500))
                .apply()
        }
    }
}
