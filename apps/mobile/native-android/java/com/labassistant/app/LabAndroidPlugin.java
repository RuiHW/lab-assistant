package com.labassistant.app;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LabAndroid")
public class LabAndroidPlugin extends Plugin {
    static final String PREFS_NATIVE = "lab_assistant_native";
    static final String KEY_PENDING_OAUTH = "pending_oauth_url";
    static final String KEY_PENDING_TAB = "pending_launch_tab";

    static final String PREFS_WIDGET = "lab_assistant_widget";
    static final String KEY_SNAPSHOT_JSON = "snapshot_json";

    private static volatile LabAndroidPlugin activeInstance = null;
    private static volatile ServerSocket activeLoopbackServer = null;
    private static final ExecutorService IO_EXECUTOR = Executors.newCachedThreadPool();

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void captureIntent(Context ctx, Intent intent) {
        if (ctx == null || intent == null) {
            return;
        }
        Context appCtx = ctx.getApplicationContext();
        SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NATIVE, Context.MODE_PRIVATE);

        boolean openToday = intent.getBooleanExtra("open_today_tab", false)
            || "com.labassistant.app.OPEN_TODAY".equals(intent.getAction());
        if (openToday) {
            prefs.edit().putString(KEY_PENDING_TAB, "today").apply();
            LabAndroidPlugin inst = activeInstance;
            if (inst != null) {
                JSObject payload = new JSObject();
                payload.put("tab", "today");
                inst.notifyListeners("openTab", payload);
            }
        }

        Uri data = intent.getData();
        if (data == null) {
            return;
        }
        String url = data.toString();
        String scheme = data.getScheme() != null ? data.getScheme().toLowerCase(Locale.ROOT) : "";
        boolean isOAuthScheme = scheme.startsWith("com.googleusercontent.apps.") || "com.labassistant.app".equals(scheme);
        boolean isOAuthCallback = url.contains("oauth2redirect") || url.contains("code=") || url.contains("error=");

        if (isOAuthScheme && isOAuthCallback) {
            prefs.edit().putString(KEY_PENDING_OAUTH, url).apply();
            LabAndroidPlugin inst = activeInstance;
            if (inst != null) {
                JSObject ret = new JSObject();
                ret.put("url", url);
                inst.notifyListeners("oauthCallback", ret);
            }
        }
    }

    @PluginMethod
    public void getBuildInfo(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        try {
            PackageManager pm = ctx.getPackageManager();
            PackageInfo pkgInfo = pm.getPackageInfo(ctx.getPackageName(), 0);
            ApplicationInfo appInfo = pm.getApplicationInfo(ctx.getPackageName(), PackageManager.GET_META_DATA);
            long vCode = Build.VERSION.SDK_INT >= 28 ? pkgInfo.getLongVersionCode() : (long) pkgInfo.versionCode;
            Bundle meta = appInfo.metaData;
            String schemes = meta != null ? meta.getString("lab_assistant.oauth_schemes", "") : "";
            String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "";
            String lowerMan = manufacturer.toLowerCase(Locale.ROOT);
            boolean isXiaomi = lowerMan.contains("xiaomi") || lowerMan.contains("redmi") || lowerMan.contains("poco");

            ret.put("packageName", ctx.getPackageName());
            ret.put("versionName", pkgInfo.versionName != null ? pkgInfo.versionName : "");
            ret.put("versionCode", vCode);
            ret.put("oauthSchemes", schemes);
            ret.put("manufacturer", manufacturer);
            ret.put("model", Build.MODEL != null ? Build.MODEL : "");
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            ret.put("isXiaomi", isXiaomi);
            call.resolve(ret);
        } catch (Exception err) {
            call.reject("读取安装包信息失败: " + err.getMessage(), err);
        }
    }

    @PluginMethod
    public void consumePendingOAuthUrl(PluginCall call) {
        SharedPreferences prefs = getContext().getApplicationContext().getSharedPreferences(PREFS_NATIVE, Context.MODE_PRIVATE);
        String url = prefs.getString(KEY_PENDING_OAUTH, "");
        if (url != null && !url.isEmpty()) {
            prefs.edit().remove(KEY_PENDING_OAUTH).apply();
        }
        JSObject ret = new JSObject();
        ret.put("url", url != null ? url : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingLaunchTab(PluginCall call) {
        SharedPreferences prefs = getContext().getApplicationContext().getSharedPreferences(PREFS_NATIVE, Context.MODE_PRIVATE);
        String tab = prefs.getString(KEY_PENDING_TAB, "");
        if (tab != null && !tab.isEmpty()) {
            prefs.edit().remove(KEY_PENDING_TAB).apply();
        }
        JSObject ret = new JSObject();
        ret.put("tab", tab != null ? tab : "");
        call.resolve(ret);
    }

    private String launchExternalBrowser(Context ctx, String url) {
        PackageManager pm = ctx.getPackageManager();
        String[] preferredPackages = new String[] {
            "com.android.chrome",
            "com.microsoft.emmx",
            "org.mozilla.firefox"
        };
        for (String pkg : preferredPackages) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                intent.setPackage(pkg);
                ResolveInfo resolved = pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
                if (resolved != null) {
                    ctx.startActivity(intent);
                    return pkg;
                }
            } catch (Exception ignored) {
                // Fall back to next browser
            }
        }
        Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        fallback.addCategory(Intent.CATEGORY_BROWSABLE);
        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(fallback);
        return "default";
    }

    @PluginMethod
    public void openOAuthBrowser(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("无效的 OAuth 授权地址");
            return;
        }
        try {
            String browserUsed = launchExternalBrowser(getContext(), url);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("browser", browserUsed);
            call.resolve(ret);
        } catch (Exception err) {
            call.reject("无法拉起系统浏览器完成 Google 授权: " + err.getMessage(), err);
        }
    }

    @PluginMethod
    public void runLoopbackOAuth(PluginCall call) {
        String template = call.getString("authUrlTemplate", "");
        int timeoutMs = call.getInt("timeoutMs", 180000);
        if (template == null || !template.contains("__REDIRECT_URI__")) {
            call.reject("缺少有效的 authUrlTemplate 参数");
            return;
        }

        if (activeLoopbackServer != null) {
            try {
                activeLoopbackServer.close();
            } catch (Exception ignored) {}
            activeLoopbackServer = null;
        }

        IO_EXECUTOR.execute(() -> {
            ServerSocket server = null;
            try {
                server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
                server.setSoTimeout(Math.max(30000, timeoutMs));
                activeLoopbackServer = server;

                String redirectUri = "http://127.0.0.1:" + server.getLocalPort() + "/oauth2callback";
                String encodedRedirect = URLEncoder.encode(redirectUri, "UTF-8");
                String authUrl = template.replace("__REDIRECT_URI__", encodedRedirect);

                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        launchExternalBrowser(getContext(), authUrl);
                    } catch (Exception ignored) {}
                });

                JSObject result = null;
                for (int attempt = 0; attempt < 6; attempt += 1) {
                    try (Socket socket = server.accept()) {
                        socket.setSoTimeout(8000);
                        BufferedReader reader = new BufferedReader(
                            new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8)
                        );
                        String reqLine = reader.readLine();
                        if (reqLine == null || !reqLine.startsWith("GET ")) {
                            writeHtml(socket, "400 Bad Request", "无效请求", false);
                            continue;
                        }
                        String[] parts = reqLine.split(" ");
                        String target = parts.length >= 2 ? parts[1] : "/";
                        if (!target.startsWith("/oauth2callback")) {
                            writeHtml(socket, "404 Not Found", "", false);
                            continue;
                        }

                        Uri parsed = Uri.parse("http://127.0.0.1" + target);
                        String error = parsed.getQueryParameter("error");
                        String errorDesc = parsed.getQueryParameter("error_description");
                        String code = parsed.getQueryParameter("code");
                        String state = parsed.getQueryParameter("state");

                        if (error != null && !error.isEmpty()) {
                            String msg = errorDesc != null && !errorDesc.isEmpty() ? errorDesc : error;
                            writeHtml(socket, "400 Bad Request", "Google 授权失败：" + msg, false);
                            call.reject("Google 授权拒绝或失败：" + msg);
                            return;
                        }

                        writeHtml(socket, "200 OK", "Google Drive 授权成功，正在自动返回「湿实验助手」…", true);
                        result = new JSObject();
                        result.put("code", code != null ? code : "");
                        result.put("state", state != null ? state : "");
                        result.put("redirectUri", redirectUri);
                        break;
                    }
                }

                if (result == null) {
                    call.reject("未收到有效的 OAuth 回调参数");
                } else {
                    call.resolve(result);
                }
            } catch (Exception err) {
                call.reject("本地回环授权监听失败或超时：" + err.getMessage(), err);
            } finally {
                if (server != null) {
                    try {
                        server.close();
                    } catch (Exception ignored) {}
                    if (activeLoopbackServer == server) {
                        activeLoopbackServer = null;
                    }
                }
            }
        });
    }

    private void writeHtml(Socket socket, String statusLine, String message, boolean autoReturn) {
        try {
            String safeMsg = message
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;");
            String extra = autoReturn
                ? "<p style=\"margin-top:14px\"><a href=\"com.labassistant.app:/oauth2done\" "
                  + "style=\"display:inline-block;padding:10px 18px;border-radius:10px;background:#3F6F58;color:#fff;text-decoration:none;font-weight:600\">返回湿实验助手</a></p>"
                  + "<script>setTimeout(function(){window.location.href='com.labassistant.app:/oauth2done';},180);</script>"
                : "";
            String html = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>湿实验助手 OAuth</title></head>"
                + "<body style=\"font-family:sans-serif;background:#F5F5F0;color:#1E2A24;padding:36px 20px;text-align:center\">"
                + "<div style=\"max-width:420px;margin:40px auto;padding:24px;background:#fff;border-radius:14px;border:1px solid #DCE3DD\">"
                + "<h2 style=\"margin:0 0 10px;color:#3F6F58\">湿实验科学助手</h2>"
                + "<p style=\"margin:0;font-size:15px;line-height:1.5\">" + safeMsg + "</p>"
                + extra
                + "</div></body></html>";
            byte[] body = html.getBytes(StandardCharsets.UTF_8);
            String headers = "HTTP/1.1 " + statusLine + "\r\n"
                + "Content-Type: text/html; charset=utf-8\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Connection: close\r\n\r\n";
            OutputStream out = socket.getOutputStream();
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            out.write(body);
            out.flush();
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void updateTodayWidget(PluginCall call) {
        String payloadJson = call.getString("payloadJson", "{}");
        Context appCtx = getContext().getApplicationContext();
        SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_WIDGET, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_SNAPSHOT_JSON, payloadJson != null ? payloadJson : "{}").apply();
        TodayWidgetProvider.refreshAllWidgets(appCtx);
        JSObject ret = new JSObject();
        ret.put("updated", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPinTodayWidget(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < 26) {
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, TodayWidgetProvider.class);
        boolean supported = mgr != null && mgr.isRequestPinAppWidgetSupported();
        boolean requested = false;
        if (supported) {
            requested = mgr.requestPinAppWidget(provider, null, null);
        }
        ret.put("supported", supported);
        ret.put("requested", requested);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSystemSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", ctx.getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception err) {
            call.reject("无法打开应用详情页: " + err.getMessage(), err);
        }
    }
}
