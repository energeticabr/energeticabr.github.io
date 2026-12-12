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
    private String session;
    private RectF region;
    private boolean startedInReport;
    private double initialSpan;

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
            session = nextSession;
            region = next;
            startedInReport = false;
            initialSpan = 0;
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
                getBridge().getWebView().setOnTouchListener(null);
                session = null;
                region = null;
                startedInReport = false;
                initialSpan = 0;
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
                startedInReport = insideReport(view, event, 0);
                initialSpan = 0;
                break;
            case MotionEvent.ACTION_POINTER_DOWN:
                startedInReport = startedInReport && event.getPointerCount() == 2
                    && insideReport(view, event, 0) && insideReport(view, event, 1);
                initialSpan = startedInReport ? span(event) : 0;
                break;
            case MotionEvent.ACTION_POINTER_UP:
                if (event.getPointerCount() == 2 && initialSpan > 0) {
                    JSObject data = new JSObject();
                    data.put("session", session);
                    data.put("scale", span(event) / initialSpan);
                    notifyListeners("pinch", data);
                }
                // End on the first finger lifted and emit at most once per sequence.
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                startedInReport = false;
                initialSpan = 0;
                break;
            default:
                break;
        }
    }

    private static double span(MotionEvent event) {
        return Math.hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1));
    }
}
