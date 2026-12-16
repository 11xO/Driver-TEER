package com.teer.driver;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import me.pushy.sdk.Pushy;

@CapacitorPlugin(name = "Pushy")
public class PushyPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void registerForArea(PluginCall call) {
        String area = call.getString("area");
        if (area == null || area.trim().isEmpty()) {
            call.reject("A signed-in driver's area is required");
            return;
        }

        executor.execute(() -> {
            try {
                Context context = getContext();
                String token = Pushy.register(context);
                String topic = topicForArea(area);
                SharedPreferences prefs = context.getSharedPreferences("teer-pushy", Context.MODE_PRIVATE);
                String previousTopic = prefs.getString("areaTopic", null);
                if (previousTopic != null && !previousTopic.equals(topic)) {
                    Pushy.unsubscribe(previousTopic, context);
                }
                Pushy.subscribe(topic, context);
                prefs.edit().putString("areaTopic", topic).apply();

                JSObject result = new JSObject();
                result.put("token", token);
                result.put("topic", topic);
                call.resolve(result);
            } catch (Exception error) {
                Log.e("Pushy", "Pushy registration or area subscription failed", error);
                call.reject("Pushy registration failed: " + error.getMessage(), error);
            }
        });
    }

    private static String topicForArea(String area) throws Exception {
        String normalizedArea = area.strip().toLowerCase(java.util.Locale.ROOT);
        String slug = normalizedArea.replaceAll("[^a-z0-9._-]+", "_")
                .replaceAll("_+", "_")
                .replaceAll("^[_.-]+|[_.-]+$", "");
        if (slug.isEmpty()) slug = "area";
        if (slug.length() > 60) slug = slug.substring(0, 60).replaceAll("[_.-]+$", "");

        byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(normalizedArea.getBytes(StandardCharsets.UTF_8));
        StringBuilder suffix = new StringBuilder();
        for (int i = 0; i < 6; i++) suffix.append(String.format(java.util.Locale.ROOT, "%02x", digest[i]));
        return "drivers_" + slug + "_" + suffix;
    }
}
