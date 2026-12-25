package com.labassistant.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

public class TodayWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_WIDGET_REFRESH = "com.labassistant.app.WIDGET_REFRESH";

    private static class TaskItem {
        final String text;
        final String tag;
        final int dotResId;

        TaskItem(String text, String tag, int dotResId) {
            this.text = text;
            this.tag = tag;
            this.dotResId = dotResId;
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_WIDGET_REFRESH.equals(action)
            || Intent.ACTION_DATE_CHANGED.equals(action)
            || Intent.ACTION_TIME_CHANGED.equals(action)
            || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            refreshAllWidgets(context);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateWidgets(context, appWidgetManager, appWidgetIds);
    }

    public static void refreshAllWidgets(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(appCtx);
        if (mgr == null) return;
        ComponentName cn = new ComponentName(appCtx, TodayWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        if (ids != null && ids.length > 0) {
            updateWidgets(appCtx, mgr, ids);
        }
    }

    private static void updateWidgets(Context context, AppWidgetManager mgr, int[] appWidgetIds) {
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(LabAndroidPlugin.PREFS_WIDGET, Context.MODE_PRIVATE);
        String raw = prefs.getString(LabAndroidPlugin.KEY_SNAPSHOT_JSON, "{}");

        SimpleDateFormat dateFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        SimpleDateFormat headerFmt = new SimpleDateFormat("MM/dd E", Locale.CHINA);
        SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm", Locale.US);
        Date nowDate = new Date();
        String todayStr = dateFmt.format(nowDate);
        String headerDate = "今日 · " + headerFmt.format(nowDate);

        List<TaskItem> items = new ArrayList<>();
        String updatedClock = timeFmt.format(nowDate);
        int activeCount = 0;
        int cageDueCount = 0;
        int stepDueCount = 0;

        try {
            JSONObject snap = new JSONObject(raw != null && !raw.isEmpty() ? raw : "{}");
            String snapTime = snap.optString("updatedTime", "");
            if (!snapTime.isEmpty()) {
                updatedClock = snapTime;
            }

            // 1. Active running timer
            JSONObject active = snap.optJSONObject("activeTimer");
            if (active != null && !active.optString("title", "").isEmpty()) {
                activeCount = 1;
                String title = active.optString("title", "");
                long endsAtMs = active.optLong("endsAtMs", 0L);
                String tag;
                if (endsAtMs > 0L) {
                    long diffSec = (endsAtMs - System.currentTimeMillis()) / 1000L;
                    if (diffSec < 0L) {
                        long overMin = Math.max(1L, (-diffSec + 59L) / 60L);
                        tag = "超时 " + overMin + "m";
                    } else {
                        long remMin = Math.max(0L, (diffSec + 59L) / 60L);
                        tag = "剩 " + remMin + "m";
                    }
                } else {
                    tag = "进行中";
                }
                items.add(new TaskItem("计时 · " + title, tag, R.drawable.widget_dot_live));
            }

            // 2. Overdue, today, and tomorrow animal cages (hide cages already checked today)
            JSONArray cages = snap.optJSONArray("cages");
            if (cages != null) {
                Date todayMidnight = dateFmt.parse(todayStr);
                for (int i = 0; i < cages.length(); i += 1) {
                    JSONObject c = cages.optJSONObject(i);
                    if (c == null) continue;
                    String nextCheckAt = c.optString("nextCheckAt", "");
                    if (nextCheckAt.isEmpty()) continue;
                    String lastCheckedAt = c.optString("lastCheckedAt", "");
                    if (lastCheckedAt.length() > 10) lastCheckedAt = lastCheckedAt.substring(0, 10);
                    long daysDiff = 0L;
                    try {
                        Date targetDate = dateFmt.parse(nextCheckAt.length() > 10 ? nextCheckAt.substring(0, 10) : nextCheckAt);
                        if (todayMidnight != null && targetDate != null) {
                            daysDiff = TimeUnit.MILLISECONDS.toDays(targetDate.getTime() - todayMidnight.getTime());
                        }
                    } catch (Exception ignored) {
                        continue;
                    }
                    if (daysDiff > 1L || (daysDiff > 0L && todayStr.equals(lastCheckedAt))) {
                        continue;
                    }
                    cageDueCount += 1;
                    String cageId = c.optString("cageId", "");
                    String purpose = c.optString("checkPurpose", "");

                    String tag = daysDiff < 0L ? ("逾期" + Math.abs(daysDiff) + "天") : (daysDiff == 1L ? "明日巡检" : "今日巡检");
                    int dotRes = daysDiff <= 0L ? R.drawable.widget_dot_urgent : R.drawable.widget_dot_normal;
                    String label = "笼位 " + cageId + (purpose.isEmpty() ? "" : " · " + purpose);
                    items.add(new TaskItem(label, tag, dotRes));
                }
            }

            // 3. Today's scheduled experiment steps (offline 7-day lookup)
            JSONObject days = snap.optJSONObject("days");
            JSONArray todaySteps = days != null ? days.optJSONArray(todayStr) : null;
            if (todaySteps != null) {
                for (int i = 0; i < todaySteps.length(); i += 1) {
                    JSONObject st = todaySteps.optJSONObject(i);
                    if (st == null) continue;
                    String status = st.optString("status", "pending");
                    if ("done".equals(status)) continue;
                    if ("in_progress".equals(status) && activeCount > 0) {
                        continue;
                    }
                    stepDueCount += 1;
                    String stepTitle = st.optString("title", "");
                    String schedTitle = st.optString("scheduleTitle", "");
                    int durMin = st.optInt("durationMinutes", 30);
                    String text = schedTitle.isEmpty() ? stepTitle : (schedTitle + " · " + stepTitle);
                    String tag = durMin + "m";
                    items.add(new TaskItem(text, tag, R.drawable.widget_dot_normal));
                }
            }
        } catch (Exception ignored) {}

        int totalCount = activeCount + cageDueCount + stepDueCount;
        String badgeText = totalCount > 0 ? (totalCount + " 项待办") : "今日空闲";
        String footerText = "计时 " + activeCount + " · 笼位 " + cageDueCount + " · 日程 " + stepDueCount + "  |  同步 " + updatedClock;

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setAction("com.labassistant.app.OPEN_TODAY");
        openIntent.putExtra("open_today_tab", true);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPending = PendingIntent.getActivity(context, 101, openIntent, piFlags);

        Intent refreshIntent = new Intent(context, TodayWidgetProvider.class);
        refreshIntent.setAction(ACTION_WIDGET_REFRESH);
        PendingIntent refreshPending = PendingIntent.getBroadcast(context, 102, refreshIntent, piFlags);

        int[] rowIds = new int[] { R.id.widget_row_1, R.id.widget_row_2, R.id.widget_row_3, R.id.widget_row_4 };
        int[] dotIds = new int[] { R.id.widget_dot_1, R.id.widget_dot_2, R.id.widget_dot_3, R.id.widget_dot_4 };
        int[] textIds = new int[] { R.id.widget_text_1, R.id.widget_text_2, R.id.widget_text_3, R.id.widget_text_4 };
        int[] tagIds = new int[] { R.id.widget_tag_1, R.id.widget_tag_2, R.id.widget_tag_3, R.id.widget_tag_4 };

        for (int appWidgetId : appWidgetIds) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);
            views.setTextViewText(R.id.widget_header_date, headerDate);
            views.setTextViewText(R.id.widget_badge_count, badgeText);
            views.setTextViewText(R.id.widget_footer, footerText);

            views.setOnClickPendingIntent(R.id.widget_root, openPending);
            views.setOnClickPendingIntent(R.id.widget_refresh_btn, refreshPending);

            if (items.isEmpty()) {
                views.setViewVisibility(R.id.widget_empty, View.VISIBLE);
                for (int i = 0; i < rowIds.length; i += 1) {
                    views.setViewVisibility(rowIds[i], View.GONE);
                }
            } else {
                views.setViewVisibility(R.id.widget_empty, View.GONE);
                for (int i = 0; i < rowIds.length; i += 1) {
                    if (i < items.size()) {
                        TaskItem item = items.get(i);
                        views.setViewVisibility(rowIds[i], View.VISIBLE);
                        views.setImageViewResource(dotIds[i], item.dotResId);
                        views.setTextViewText(textIds[i], item.text);
                        views.setTextViewText(tagIds[i], item.tag);
                    } else {
                        views.setViewVisibility(rowIds[i], View.GONE);
                    }
                }
            }

            mgr.updateAppWidget(appWidgetId, views);
        }
    }
}
