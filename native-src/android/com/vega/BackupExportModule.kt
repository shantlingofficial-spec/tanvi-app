package com.vega

import android.app.Activity
import android.content.Intent
import android.net.Uri
import com.facebook.react.bridge.*
import androidx.work.WorkManager

class BackupExportModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), ActivityEventListener {
    private var pending: Pair<Promise, String>? = null

    init { context.addActivityEventListener(this) }
    override fun getName() = "BackupExport"

    @ReactMethod
    fun save(fileName: String, content: String, promise: Promise) {
        context.runOnUiQueueThread {
            val activity = context.currentActivity
            if (activity == null || pending != null) {
                promise.reject("EXPORT_UNAVAILABLE", "The backup save dialog is unavailable.")
                return@runOnUiQueueThread
            }
            pending = promise to content
            try {
                activity.startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "application/json"
                    putExtra(Intent.EXTRA_TITLE, fileName)
                    addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                }, REQUEST_SAVE)
            } catch (error: Exception) {
                pending = null
                promise.reject("EXPORT_PICKER_FAILED", error)
            }
        }
    }

    @ReactMethod
    fun setAudioCacheSnapshot(snapshot: String, promise: Promise) {
        Thread {
            try {
                AudioCacheBackupWorker.saveSnapshot(context, snapshot)
                promise.resolve(true)
            } catch (error: Exception) {
                promise.reject("AUDIO_CACHE_SNAPSHOT_FAILED", error)
            }
        }.start()
    }

    @ReactMethod
    fun configureAudioCacheBackup(folderUri: String, frequency: String, snapshot: String, promise: Promise) {
        Thread {
            try {
                AudioCacheBackupWorker.saveSnapshot(context, snapshot)
                val workManager = WorkManager.getInstance(context)
                val preferences = AudioCacheBackupWorker.preferences(context)

                if (frequency == "off") {
                    workManager.cancelUniquePeriodicWork(AudioCacheBackupWorker.PERIODIC_WORK_NAME)
                    preferences.edit()
                        .putString(AudioCacheBackupWorker.KEY_FREQUENCY, "off")
                        .remove(AudioCacheBackupWorker.KEY_FOLDER_URI)
                        .apply()
                    promise.resolve(true)
                    return@Thread
                }

                val intervalMillis = AudioCacheBackupWorker.intervalMillis(frequency)
                    ?: error("Unsupported audio cache backup frequency.")
                val uri = Uri.parse(folderUri)
                persistFolderPermission(uri)
                preferences.edit()
                    .putString(AudioCacheBackupWorker.KEY_FREQUENCY, frequency)
                    .putString(AudioCacheBackupWorker.KEY_FOLDER_URI, folderUri)
                    .apply()

                // Create the first shared-folder copy when the schedule is enabled.
                AudioCacheBackupWorker.writeBackup(context, uri, snapshot)
                AudioCacheBackupWorker.markBackupSuccess(context)
                AudioCacheBackupWorker.schedule(context, intervalMillis)
                promise.resolve(true)
            } catch (error: Exception) {
                AudioCacheBackupWorker.markBackupFailure(context, error)
                promise.reject("AUDIO_CACHE_BACKUP_SETUP_FAILED", error)
            }
        }.start()
    }

    @ReactMethod
    fun backupAudioCacheNow(folderUri: String, snapshot: String, promise: Promise) {
        Thread {
            try {
                AudioCacheBackupWorker.saveSnapshot(context, snapshot)
                val uri = Uri.parse(folderUri)
                persistFolderPermission(uri)
                AudioCacheBackupWorker.preferences(context).edit()
                    .putString(AudioCacheBackupWorker.KEY_FOLDER_URI, folderUri)
                    .apply()
                AudioCacheBackupWorker.writeBackup(context, uri, snapshot)
                AudioCacheBackupWorker.markBackupSuccess(context)
                promise.resolve(true)
            } catch (error: Exception) {
                AudioCacheBackupWorker.markBackupFailure(context, error)
                promise.reject("AUDIO_CACHE_BACKUP_FAILED", error)
            }
        }.start()
    }

    @ReactMethod
    fun getAudioCacheBackupStatus(promise: Promise) {
        val preferences = AudioCacheBackupWorker.preferences(context)
        val status = Arguments.createMap().apply {
            putString("frequency", preferences.getString(AudioCacheBackupWorker.KEY_FREQUENCY, "off"))
            putDouble("lastBackupAt", preferences.getLong(AudioCacheBackupWorker.KEY_LAST_BACKUP_AT, 0L).toDouble())
            putString("lastError", preferences.getString(AudioCacheBackupWorker.KEY_LAST_ERROR, ""))
        }
        promise.resolve(status)
    }

    private fun persistFolderPermission(uri: Uri) {
        val resolver = context.contentResolver
        val alreadyPersisted = resolver.persistedUriPermissions.any { permission ->
            permission.uri == uri && permission.isReadPermission && permission.isWritePermission
        }
        if (!alreadyPersisted) {
            resolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQUEST_SAVE) return
        val (promise, content) = pending ?: return
        pending = null
        if (resultCode != Activity.RESULT_OK) {
            promise.resolve(false)
            return
        }
        val uri = data?.data
        if (uri == null) {
            promise.reject("EXPORT_NO_FILE", "No backup destination was returned.")
            return
        }
        Thread {
            try {
                val output = context.contentResolver.openOutputStream(uri, "wt")
                    ?: error("Cannot open the selected backup file.")
                output.use { it.write(content.toByteArray(Charsets.UTF_8)) }
                promise.resolve(true)
            } catch (error: Exception) {
                promise.reject("EXPORT_WRITE_FAILED", error)
            }
        }.start()
    }

    override fun onNewIntent(intent: Intent) {}

    override fun invalidate() {
        context.removeActivityEventListener(this)
        pending?.first?.reject("EXPORT_CANCELLED", "Backup export was interrupted.")
        pending = null
        super.invalidate()
    }

    companion object { private const val REQUEST_SAVE = 48723 }
}
