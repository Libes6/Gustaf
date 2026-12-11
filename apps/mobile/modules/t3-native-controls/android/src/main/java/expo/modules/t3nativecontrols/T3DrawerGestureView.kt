package expo.modules.t3nativecontrols

import android.content.Context
import android.graphics.Rect
import android.os.Build
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.min
import kotlin.math.roundToInt

class T3DrawerGestureView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val density = resources.displayMetrics.density

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      // Android grants 200dp of back-gesture exclusion per edge. Keep the ends for Back.
      val halfHeight = min(h / 2, (100 * density).roundToInt())
      systemGestureExclusionRects = listOf(Rect(0, h / 2 - halfHeight,
        min(w, (32 * density).roundToInt()), h / 2 + halfHeight))
    }
  }
}
