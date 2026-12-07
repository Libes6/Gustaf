package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.google.android.gms.wearable.Wearable
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  private val pending = java.util.concurrent.ConcurrentHashMap<String, com.google.android.gms.tasks.TaskCompletionSource<ByteArray>>()
  private val rpc = com.google.android.gms.wearable.MessageClient.RpcService { _, _, bytes ->
    val key = java.util.UUID.randomUUID().toString()
    val result = com.google.android.gms.tasks.TaskCompletionSource<ByteArray>()
    pending[key] = result
    sendEvent("wearRequest", mapOf("key" to key, "payload" to bytes.toString(Charsets.UTF_8)))
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
      pending.remove(key)?.trySetResult("{}".toByteArray())
    }, 15000)
    result.task
  }

  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Events("wearRequest")
    OnCreate {
      appContext.reactContext?.let { Wearable.getMessageClient(it).addRpcService(rpc, "/gustaf/sessions") }
    }
    OnDestroy {
      appContext.reactContext?.let { Wearable.getMessageClient(it).removeRpcService(rpc) }
    }
    Function("completeWearRequest") { key: String, response: String ->
      pending.remove(key)?.trySetResult(response.toByteArray())
      Unit
    }

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    Function("hasWearInstaller") {
      appContext.reactContext?.assets?.list("")?.contains("gustaf-wear.apk") == true
    }

    Function("openWearInstaller") {
      appContext.currentActivity?.let { activity ->
        activity.runOnUiThread { WearInstaller(activity).open() }
      }
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }
}
