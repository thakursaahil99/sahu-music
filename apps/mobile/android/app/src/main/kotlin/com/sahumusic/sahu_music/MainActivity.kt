package com.sahumusic.sahu_music

import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.util.Rational
import com.ryanheise.audioservice.AudioServiceActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * The app's only activity. It extends audio_service's activity (the media notification reopens it)
 * and adds two things through the "sahu/system" channel:
 *
 *  - Picture-in-picture for YouTube songs: while a YouTube video plays, leaving the app (home
 *    button, gesture, another app) keeps the video playing in a small floating window with
 *    previous / play-pause / next buttons, so the listener can do other things. YouTube's terms
 *    need the video to stay visible, so it still pauses when the window is closed or the screen
 *    turns off.
 *  - Battery: whether Android may stop the app in the background, and a shortcut to the setting.
 *    Some phones (Xiaomi, Vivo, Oppo, Realme…) stop background music unless this is allowed.
 */
class MainActivity : AudioServiceActivity() {
    private var channel: MethodChannel? = null

    /** A YouTube video is playing: leaving the app should open the floating window. */
    private var autoPip = false
    private var playing = false
    private var hasPrev = false
    private var hasNext = false

    /** Buttons in the floating window: they arrive here as broadcasts from the system. */
    private val pipReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.getStringExtra(EXTRA_COMMAND) ?: return
            channel?.invokeMethod("pipAction", action)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val filter = IntentFilter(ACTION_PIP_CONTROL)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(pipReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(pipReceiver, filter)
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(pipReceiver)
        } catch (_: Exception) {
        }
        super.onDestroy()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "sahu/system").also { ch ->
            ch.setMethodCallHandler { call, result ->
                when (call.method) {
                    "pipSupported" -> result.success(pipSupported())
                    "setPip" -> {
                        autoPip = call.argument<Boolean>("auto") == true
                        playing = call.argument<Boolean>("playing") == true
                        hasPrev = call.argument<Boolean>("hasPrev") == true
                        hasNext = call.argument<Boolean>("hasNext") == true
                        applyPipParams()
                        result.success(null)
                    }
                    "enterPip" -> result.success(enterPip())
                    "batteryUnrestricted" -> result.success(batteryUnrestricted())
                    "openBatterySettings" -> {
                        openBatterySettings()
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    /** audio_service keeps the engine alive after the activity goes: drop the handler that points at this one. */
    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        channel?.setMethodCallHandler(null)
        channel = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    private fun pipSupported(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    private fun control(requestCode: Int, icon: Int, title: String, command: String, enabled: Boolean): RemoteAction {
        val intent = Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_COMMAND, command)
        val pending = PendingIntent.getBroadcast(this, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return RemoteAction(Icon.createWithResource(this, icon), title, title, pending).also { it.isEnabled = enabled }
    }

    private fun pipParams(): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val actions = listOf(
            control(1, android.R.drawable.ic_media_previous, "Previous", "previous", hasPrev),
            if (playing) control(2, android.R.drawable.ic_media_pause, "Pause", "toggle", true)
            else control(2, android.R.drawable.ic_media_play, "Play", "toggle", true),
            control(3, android.R.drawable.ic_media_next, "Next", "next", hasNext),
        )
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).setActions(actions)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12+: the system opens the window itself, with a smooth animation
            builder.setAutoEnterEnabled(autoPip)
            builder.setSeamlessResizeEnabled(true)
        }
        return builder.build()
    }

    private fun applyPipParams() {
        if (!pipSupported()) return
        try {
            pipParams()?.let { setPictureInPictureParams(it) }
        } catch (_: Exception) {
            // some devices refuse PiP params while the activity is not resumed; the next call retries
        }
    }

    private fun enterPip(): Boolean {
        if (!pipSupported()) return false
        return try {
            pipParams()?.let { enterPictureInPictureMode(it) } ?: false
        } catch (_: Exception) {
            false
        }
    }

    /** Android 8–11 have no auto-enter: open the window when the listener leaves the app. */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (autoPip && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) enterPip()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        channel?.invokeMethod("pipChanged", isInPictureInPictureMode)
    }

    private fun batteryUnrestricted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(packageName)
    }

    /** The battery-optimisation list (the listener picks "Don't optimise"); the app's info page as a fallback. */
    private fun openBatterySettings() {
        val intents = listOf(
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")),
        )
        for (intent in intents) {
            try {
                startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            } catch (_: Exception) {
                // not on this phone: try the next screen
            }
        }
    }

    private companion object {
        const val ACTION_PIP_CONTROL = "com.sahumusic.sahu_music.PIP_CONTROL"
        const val EXTRA_COMMAND = "command"
    }
}
