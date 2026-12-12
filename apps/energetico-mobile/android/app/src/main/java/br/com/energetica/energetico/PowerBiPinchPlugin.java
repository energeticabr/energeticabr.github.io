package br.com.energetica.energetico;

import android.graphics.RectF;
import android.view.MotionEvent;
import android.webkit.WebView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PowerBiPinch")
public class PowerBiPinchPlugin extends Plugin {
    private static final long SAMPLE_INTERVAL_MS = 32;
    private String session;
    private RectF region;
    private boolean startedInReport;
    private double initialSpan;
    private long lastSampleTime;

    @PluginMethod
    public void setRegion(PluginCall call) {
        String nextSession = call.getString("session");
        JSArray edges = call.getArray("edges");
        if (nextSession == null || edges == null || edges.length() != 4) {
            call.reject("Invalid Power BI touch region");
            return;
        }
        RectF next = new RectF(
            (float) edges.optDouble(0), (float) edges.optDouble(1),
            (float) edges.optDouble(2), (float) edges.optDouble(3)
        );
        if (!(next.left < next.right && next.top < next.bottom)) {
            call.reject("Invalid Power BI touch region");
            return;
        }
        getActivity().runOnUiThread(() -> {
            cancelPinch();
            session = nextSession;
            region = next;
            getBridge().getWebView().setOnTouchListener((view, event) -> {
                observeTouch((WebView) view, event);
                // Leave normal scrolling, taps and report filters to the WebView.
                return false;
            });
            call.resolve();
        });
    }

    @PluginMethod
    public void clearRegion(PluginCall call) {
        String previousSession = call.getString("session");
        getActivity().runOnUiThread(() -> {
            if (previousSession != null && previousSession.equals(session)) {
                cancelPinch();
                getBridge().getWebView().setOnTouchListener(null);
                session = null;
                region = null;
            }
            call.resolve();
        });
    }

    private boolean insideReport(WebView view, MotionEvent event, int pointer) {
        float width = view.getWidth();
        return width > 0 && region.contains(event.getX(pointer) / width, event.getY(pointer) / width);
    }

    private void observeTouch(WebView view, MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                cancelPinch();
                startedInReport = insideReport(view, event, 0);
                break;
            case MotionEvent.ACTION_POINTER_DOWN:
                if (!startedInReport || event.getPointerCount() != 2
                    || !insideReport(view, event, 0) || !insideReport(view, event, 1)) {
                    cancelPinch();
                    break;
                }
                initialSpan = span(event);
                lastSampleTime = event.getEventTime();
                if (initialSpan > 0) emitPinch("start", 1);
                break;
            case MotionEvent.ACTION_MOVE:
                if (initialSpan > 0 && event.getPointerCount() == 2
                    && event.getEventTime() - lastSampleTime >= SAMPLE_INTERVAL_MS) {
                    lastSampleTime = event.getEventTime();
                    emitPinch("change", span(event) / initialSpan);
                }
                break;
            case MotionEvent.ACTION_POINTER_UP:
                if (event.getPointerCount() == 2 && initialSpan > 0) {
                    emitPinch("end", span(event) / initialSpan);
                    initialSpan = 0;
                }
                cancelPinch();
                break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                cancelPinch();
                break;
            default:
                break;
        }
    }

    private void cancelPinch() {
        if (initialSpan > 0) emitPinch("cancel", 1);
        initialSpan = 0;
        startedInReport = false;
    }

    private void emitPinch(String phase, double scale) {
        JSObject data = new JSObject();
        data.put("session", session);
        data.put("phase", phase);
        data.put("scale", scale);
        notifyListeners("pinch", data);
    }

    private static double span(MotionEvent event) {
        return Math.hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1));
    }
}
