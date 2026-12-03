package ai.gemies.fixture;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Intent;
import android.os.Bundle;
import android.os.Debug;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.FrameMetrics;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/**
 * Runs inside the offline fixture APK. No operating-system UI or other application is an input
 * target.
 */
public final class ExchangeProbe extends Instrumentation {
  private static final String LATEST = "The final local message is visible.";
  private static final String READY = "Ready for trial";
  private static final String PACKAGE = "ai.gemies.app.viewportcheck";
  private int pairs;
  private boolean capture;
  private boolean actions;
  private Activity activity;
  private UiAutomation accessibility;
  private final List<Long> frames = new ArrayList<>();
  private int missed;
  private boolean collecting;

  @Override
  public void onCreate(Bundle args) {
    super.onCreate(args);
    pairs = Integer.parseInt(args.getString("pairs", "12"));
    capture = Boolean.parseBoolean(args.getString("capture", "false"));
    actions = Boolean.parseBoolean(args.getString("actions", "false"));
    start();
  }

  @Override
  public void onStart() {
    Bundle output = new Bundle();
    HandlerThread worker = new HandlerThread("viewport-frame-metrics");
    worker.start();
    try {
      if (!PACKAGE.equals(getTargetContext().getPackageName()))
        throw new AssertionError("Wrong target");
      accessibility = getUiAutomation();

      Intent launch =
          new Intent()
              .setClassName(PACKAGE, "ai.gemies.app.MainActivity")
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
      activity = startActivitySync(launch);
      Window.OnFrameMetricsAvailableListener listener =
          (window, metrics, dropped) -> {
            synchronized (frames) {
              if (!collecting) return;
              long duration = metrics.getMetric(FrameMetrics.TOTAL_DURATION);
              frames.add(duration);
              if (duration > metrics.getMetric(FrameMetrics.DEADLINE)) missed++;
            }
          };
      runOnMainSync(
          () ->
              activity
                  .getWindow()
                  .addOnFrameMetricsAvailableListener(listener, new Handler(worker.getLooper())));
      waitForText(READY, 60000);
      if (actions) checkActions();
      int count = actions ? 0 : pairs + 3;
      for (int pair = 0; pair < count; pair++) {
        String[] order =
            pair % 2 == 0 ? new String[] {"Fabric", "Compose"} : new String[] {"Compose", "Fabric"};
        for (String renderer : order) trial(renderer, pair - 3);
      }
      runOnMainSync(() -> activity.getWindow().removeOnFrameMetricsAvailableListener(listener));
      output.putString("result", "All trials complete");
      finish(Activity.RESULT_OK, output);
    } catch (Throwable error) {
      output.putString("failure", android.util.Log.getStackTraceString(error));
      finish(Activity.RESULT_CANCELED, output);
    } finally {
      worker.quitSafely();
    }
  }

  private void trial(String renderer, int sample) {
    AccessibilityNodeInfo open = waitForText(renderer, 10000);
    long collections = gcCount();
    long start = SystemClock.elapsedRealtimeNanos();
    click(open);
    waitForText(LATEST, 20000);
    long visible = SystemClock.elapsedRealtimeNanos() - start;
    boolean[] nativeFound = {false};
    runOnMainSync(() -> nativeFound[0] = isNativeViewport(activity.getWindow().getDecorView()));
    if (nativeFound[0] != renderer.equals("Compose"))
      throw new AssertionError("Unexpected renderer for " + renderer);
    // Give asynchronous portrait work and the last mount frame the same settling period on both
    // paths.
    SystemClock.sleep(400);
    if (capture && sample == -3 && activity.hasWindowFocus()) {
      android.graphics.Bitmap screenshot = accessibility.takeScreenshot();
      if (screenshot == null) throw new AssertionError("Cannot capture fixture window");
      try (java.io.OutputStream file =
          new java.io.FileOutputStream(
              new java.io.File(activity.getExternalFilesDir(null), renderer + ".png"))) {
        screenshot.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, file);
      } catch (java.io.IOException error) {
        throw new AssertionError("Cannot save fixture capture", error);
      } finally {
        screenshot.recycle();
      }
    }
    int[] rect = new int[2];
    runOnMainSync(
        () -> {
          View view = activity.getWindow().getDecorView();
          rect[0] = view.getWidth();
          rect[1] = view.getHeight();
        });
    synchronized (frames) {
      frames.clear();
      missed = 0;
      collecting = true;
    }
    swipe(rect[0] * .5f, rect[1] * .30f, rect[1] * .80f);
    SystemClock.sleep(180);
    swipe(rect[0] * .5f, rect[1] * .80f, rect[1] * .30f);
    SystemClock.sleep(250);
    synchronized (frames) {
      collecting = false;
      List<Long> ordered = new ArrayList<>(frames);
      java.util.Collections.sort(ordered);
      int n = ordered.size();
      int thermal = activity.getSystemService(PowerManager.class).getCurrentThermalStatus();
      Bundle result = new Bundle();
      result.putString(
          "sample",
          sample
              + ","
              + renderer
              + ","
              + (visible / 1000000.0)
              + ","
              + n
              + ","
              + missed
              + ","
              + (n > 0 ? ordered.get((int) Math.ceil(.95 * n) - 1) / 1000000.0 : -1)
              + ","
              + (gcCount() - collections)
              + ","
              + thermal);
      sendStatus(1, result);
    }
    click(waitForText("Close history", 10000));
    waitForText(READY, 10000);
    SystemClock.sleep(180);
  }

  private void checkActions() {
    click(waitForText("Compose", 10000));
    waitForText(LATEST, 10000);
    click(waitForText("Pepe", 10000));
    waitForText("Local author profile-pepe", 10000);
    hold(waitForText("https://example.org/release-notes", 10000));
    click(waitForText("Select message", 10000));
    waitForText("Selected 1 messages", 10000);
    click(waitForText(LATEST, 10000));
    waitForText("Selected 2 messages", 10000);
    click(waitForText("https://example.org/release-notes", 10000));
    waitForText("Selected 1 messages", 10000);
    click(waitForText("Close history", 10000));
    waitForText(READY, 10000);
    click(waitForText("Exchange", 10000));
    waitForText("Loaded 52 local messages", 15000);
    waitForText("https://example.org/release-notes", 10000);
    waitForText(LATEST, 10000);
    boolean[] mounted = {false};
    runOnMainSync(() -> mounted[0] = isNativeViewport(activity.getWindow().getDecorView()));
    if (!mounted[0])
      throw new AssertionError("The real exchange did not mount its native viewport");
    click(waitForText("Pepe", 10000));
    waitForText("Local author profile-pepe", 10000);
    click(waitForText("Close history", 10000));
  }

  private static long gcCount() {
    return Long.parseLong(Debug.getRuntimeStat("art.gc.gc-count"));
  }

  private static boolean isNativeViewport(View view) {
    if (view.getClass().getName().equals("ai.gemies.bloom.ExchangeHost")) return true;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++)
        if (isNativeViewport(group.getChildAt(i))) return true;
    }
    return false;
  }

  private AccessibilityNodeInfo waitForText(String text, long ms) {
    long deadline = SystemClock.uptimeMillis() + ms;
    StringBuilder seen = new StringBuilder();
    do {
      accessibility.clearCache();
      AccessibilityNodeInfo root = accessibility.getRootInActiveWindow();
      if (root != null && PACKAGE.contentEquals(root.getPackageName())) {
        // Traverse the public accessibility tree itself. Virtual Compose descendants do not
        // necessarily participate in the host View's findAccessibilityNodeInfosByText search.
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        seen.setLength(0);
        while (!pending.isEmpty()) {
          AccessibilityNodeInfo node = pending.remove();
          CharSequence label =
              node.getText() != null ? node.getText() : node.getContentDescription();
          if (label != null) {
            if (label
                    .toString()
                    .toLowerCase(java.util.Locale.ROOT)
                    .contains(text.toLowerCase(java.util.Locale.ROOT))
                && node.isVisibleToUser()) return node;
            if (seen.length() < 300) seen.append(label).append(" | ");
          }
          for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) pending.add(child);
          }
        }
      }
      SystemClock.sleep(8);
    } while (SystemClock.uptimeMillis() < deadline);
    StringBuilder host = new StringBuilder();
    runOnMainSync(() -> describeHost(activity.getWindow().getDecorView(), host));
    throw new AssertionError(
        "Timed out waiting for " + text + " in " + host + " with nodes " + seen);
  }

  private static void describeHost(View view, StringBuilder out) {
    if (view.getClass().getName().contains("Compose")
        || view.getClass().getName().contains("ExchangeHost"))
      out.append(view.getClass().getSimpleName())
          .append("(")
          .append(view.getWidth())
          .append("x")
          .append(view.getHeight())
          .append(") ");
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) describeHost(group.getChildAt(i), out);
    }
  }

  private void click(AccessibilityNodeInfo node) {
    actOn(node, AccessibilityNodeInfo.ACTION_CLICK);
  }

  private void actOn(AccessibilityNodeInfo node, int action) {
    do {
      if ((node.getActions() & action) != 0 && node.performAction(action)) return;
      node = node.getParent();
    } while (node != null && PACKAGE.contentEquals(node.getPackageName()));
    throw new AssertionError("Fixture control could not be activated");
  }

  private void hold(AccessibilityNodeInfo node) {
    android.graphics.Rect bounds = new android.graphics.Rect();
    node.getBoundsInScreen(bounds);
    int[] origin = new int[2];
    runOnMainSync(() -> activity.getWindow().getDecorView().getLocationOnScreen(origin));
    long start = SystemClock.uptimeMillis();
    for (int action : new int[] {MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
      MotionEvent event =
          MotionEvent.obtain(
              start,
              SystemClock.uptimeMillis(),
              action,
              bounds.centerX() - origin[0],
              bounds.centerY() - origin[1],
              0);
      runOnMainSync(() -> activity.dispatchTouchEvent(event));
      event.recycle();
      if (action == MotionEvent.ACTION_DOWN)
        SystemClock.sleep(android.view.ViewConfiguration.getLongPressTimeout() + 80L);
    }
  }

  private void swipe(float x, float from, float to) {
    long start = SystemClock.uptimeMillis();
    for (int i = 0; i <= 18; i++) {
      int action =
          i == 0
              ? MotionEvent.ACTION_DOWN
              : i == 18 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
      MotionEvent event =
          MotionEvent.obtain(
              start, SystemClock.uptimeMillis(), action, x, from + (to - from) * i / 18f, 0);
      // Dispatch to this activity only, even if another app or the lock screen took focus.
      runOnMainSync(() -> activity.dispatchTouchEvent(event));
      event.recycle();
      SystemClock.sleep(12);
    }
  }
}
