package expo.modules.t3agentnotifications

import android.app.Activity
import android.app.AlertDialog
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.TimeUnit

private class WatchConnection : AbsAdbConnectionManager() {
  private val alias = "gustaf-wear-installer"
  private val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  init {
    if (!keys.containsAlias(alias)) {
      KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore").apply {
        initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
          .setKeySize(2048)
          .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
          .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS).build())
        generateKeyPair()
      }
    }
    setApi(Build.VERSION.SDK_INT)
    setTimeout(20, TimeUnit.SECONDS)
  }

  override fun getPrivateKey(): PrivateKey = keys.getKey(alias, null) as PrivateKey
  override fun getCertificate(): Certificate = keys.getCertificate(alias)
  override fun getDeviceName() = "Gustaf"
}

internal class WearInstaller(private val activity: Activity) {
  private fun message(text: String) {
    if (!activity.isDestroyed && !activity.isFinishing) {
      AlertDialog.Builder(activity).setMessage(text).setPositiveButton(android.R.string.ok, null).show()
    }
  }

  private fun runWork(work: () -> Unit, success: () -> Unit) {
    Thread {
      try {
        work()
        activity.runOnUiThread { if (!activity.isDestroyed && !activity.isFinishing) success() }
      } catch (error: Exception) {
        activity.runOnUiThread { message(activity.getString(R.string.wear_failed, error.localizedMessage.orEmpty())) }
      }
    }.start()
  }

  fun open() = prompt(true, "")

  private fun prompt(pairing: Boolean, pairedHost: String) {
    val fields = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
    val address = EditText(activity).apply {
      hint = activity.getString(R.string.wear_address)
      setSingleLine()
      if (pairedHost.isNotEmpty()) setText("$pairedHost:")
    }
    fields.addView(address)
    val code = EditText(activity).apply {
      hint = activity.getString(R.string.wear_code)
      inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
    }
    if (pairing) fields.addView(code)
    val dialog = AlertDialog.Builder(activity)
      .setTitle(if (pairing) R.string.wear_pair else R.string.wear_install)
      .setMessage(if (pairing) R.string.wear_pair_help else R.string.wear_connect_help)
      .setView(fields)
      .setPositiveButton(android.R.string.ok, null)
      .setNegativeButton(android.R.string.cancel, null)
    if (pairing) dialog.setNeutralButton(R.string.wear_paired) { _, _ -> prompt(false, "") }
    val shown = dialog.show()
    shown.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
      val endpoint = address.text.toString().trim()
      val host = endpoint.substringBeforeLast(':', "")
      val port = endpoint.substringAfterLast(':').toIntOrNull()
      val pin = code.text.toString()
      if (host.isBlank() || port == null || port !in 1..65535) {
        address.error = address.hint
      } else if (pairing && !pin.matches(Regex("[0-9]{6}"))) {
        code.error = code.hint
      } else {
        shown.dismiss()
        runWork({
          WatchConnection().use { adb ->
            if (pairing) {
              check(adb.pair(host, port, pin))
            } else {
              check(adb.connect(host, port))
              val features = adb.openStream("exec:pm list features").use {
                it.openInputStream().bufferedReader().readText()
              }
              check(features.lineSequence().any { it.trim() == "feature:android.hardware.type.watch" }) {
                activity.getString(R.string.wear_not_watch)
              }
              activity.assets.open("gustaf-wear.apk").use { apk ->
                val size = java.util.zip.ZipFile(activity.applicationInfo.sourceDir).use { archive ->
                  requireNotNull(archive.getEntry("assets/gustaf-wear.apk")).size
                }
                adb.openStream("exec:cmd package install -r -S $size -").use { stream ->
                  apk.copyTo(stream.openOutputStream())
                  val result = stream.openInputStream().bufferedReader().readText().trim()
                  check(result == "Success") { result }
                }
              }
            }
          }
        }) {
          if (pairing) {
            prompt(false, host)
          } else {
            message(activity.getString(R.string.wear_done))
          }
        }
      }
    }
  }
}
