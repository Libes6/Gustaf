package io.github.libes6.gustaf.wear;

import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import com.google.android.gms.wearable.Wearable;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.*;

public final class SessionsActivity extends Activity {
  private LinearLayout panel;
  private String phone;
  private int offset;
  private int revision;
  private boolean composing;
  private EditText voiceDraft;
  private int voiceRevision;

  @Override protected void onActivityResult(int code, int result, android.content.Intent data) {
    super.onActivityResult(code, result, data);
    if (code != 81 || result != RESULT_OK || data == null || voiceDraft == null || revision != voiceRevision) return;
    java.util.List<String> words = data.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
    if (words != null && !words.isEmpty()) {
      if (voiceDraft.length() > 0) voiceDraft.append(" ");
      voiceDraft.append(words.get(0));
    }
  }

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    load(0);
  }

  private void layout() {
    ScrollView scroll = new ScrollView(this);
    panel = new LinearLayout(this);
    panel.setOrientation(LinearLayout.VERTICAL);
    int inset = getResources().getDisplayMetrics().widthPixels / 8;
    panel.setPadding(inset, inset, inset, inset);
    scroll.addView(panel);
    setContentView(scroll);
  }

  private TextView label(String value) {
    TextView view = new TextView(this);
    view.setTextSize(16);
    view.setText(value);
    panel.addView(view);
    return view;
  }

  private Button button(String title, Runnable action) {
    Button view = new Button(this);
    view.setAllCaps(false);
    view.setText(title);
    view.setOnClickListener(v -> action.run());
    panel.addView(view);
    return view;
  }

  private void failed(int version) {
    if (version != revision) return;
    layout();
    label(getString(R.string.unavailable));
    button(getString(R.string.refresh), () -> load(offset));
  }

  private void load(int start) {
    int version = ++revision;
    composing = false;
    offset = start;
    layout();
    label(getString(R.string.loading));
    Wearable.getNodeClient(this).getConnectedNodes().addOnSuccessListener(nodes -> {
      if (version != revision) return;
      if (nodes.isEmpty()) { failed(version); return; }
      phone = nodes.get(0).getId();
      String request = "{\"action\":\"list\",\"offset\":" + start + "}";
      Wearable.getMessageClient(this).sendRequest(phone, "/gustaf/sessions", request.getBytes(StandardCharsets.UTF_8))
        .addOnSuccessListener(bytes -> {
          if (version != revision) return;
          try {
            JSONObject page = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            JSONArray rows = page.getJSONArray("rows");
            int total = page.getInt("total");
            layout();
            label(getString(R.string.sessions, total));
            for (int i = 0; i < rows.length(); i++) {
              JSONObject row = rows.getJSONObject(i);
              String title = row.getString("title");
              String host = row.optString("host", "");
              String status = row.optString("status", "");
              button(title + "\n" + host + (status.isEmpty() ? "" : " · " + status), () -> compose(row));
            }
            if (start + rows.length() < total) button(getString(R.string.more), () -> load(start + rows.length()));
            if (start > 0) button(getString(R.string.previous), () -> load(Math.max(0, start - 20)));
            button(getString(R.string.refresh), () -> load(0));
          } catch (JSONException invalid) { failed(version); }
        }).addOnFailureListener(error -> failed(version));
    }).addOnFailureListener(error -> failed(version));
  }

  private void compose(JSONObject row) {
    composing = true;
    int version = ++revision;
    layout();
    label(row.optString("title"));
    TextView history = label(getString(R.string.loading));
    JSONObject query = new JSONObject();
    try {
      query.put("action", "history").put("thread", row.getString("thread")).put("environment", row.getString("environment"));
    } catch (JSONException invalid) { failed(version); return; }
    Wearable.getMessageClient(this).sendRequest(phone, "/gustaf/sessions", query.toString().getBytes(StandardCharsets.UTF_8))
      .addOnCompleteListener(task -> {
        if (revision != version) return;
        history.setText(R.string.unavailable);
        if (!task.isSuccessful()) return;
        try {
          JSONArray messages = new JSONObject(new String(task.getResult(), StandardCharsets.UTF_8)).getJSONArray("messages");
          StringBuilder lines = new StringBuilder();
          for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.getJSONObject(i);
            if (i > 0) lines.append("\n\n");
            lines.append(getString(message.getString("role").equals("user_message") ? R.string.you : R.string.assistant)).append("\n").append(message.getString("text"));
          }
          history.setText(messages.length() == 0 ? getString(R.string.empty) : lines.toString());
        } catch (JSONException ignored) {}
      });
    EditText reply = new EditText(this);
    reply.setHint(R.string.reply);
    reply.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(4000)});
    panel.addView(reply);
    TextView status = label("");
    Button dictate = button(getString(R.string.dictate), () -> {
      voiceDraft = reply;
      voiceRevision = revision;
      android.content.Intent intent = new android.content.Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
      intent.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
      try { startActivityForResult(intent, 81); }
      catch (android.content.ActivityNotFoundException unavailable) { status.setText(R.string.voice_unavailable); }
    });
    String id = UUID.randomUUID().toString();
    Button send = button(getString(R.string.send), () -> {});
    send.setOnClickListener(v -> {
      String text = reply.getText().toString().trim();
      if (text.isEmpty()) return;
      JSONObject request = new JSONObject();
      try {
        request.put("action", "reply").put("id", id).put("thread", row.getString("thread"))
          .put("environment", row.getString("environment")).put("text", text);
      } catch (JSONException invalid) { failed(version); return; }
      send.setEnabled(false);
      dictate.setEnabled(false);
      reply.setEnabled(false);
      Wearable.getMessageClient(this).sendRequest(phone, "/gustaf/sessions", request.toString().getBytes(StandardCharsets.UTF_8))
        .addOnCompleteListener(task -> {
          if (version != revision) return;
          boolean queued = false;
          if (task.isSuccessful()) {
            try { queued = new JSONObject(new String(task.getResult(), StandardCharsets.UTF_8)).optBoolean("queued"); }
            catch (JSONException ignored) {}
          }
          status.setText(queued ? R.string.queued : R.string.unavailable);
          send.setEnabled(!queued);
          dictate.setEnabled(!queued);
          if (!queued) reply.setEnabled(true);
        });
    });
    button(getString(R.string.previous), () -> load(offset));
  }

  @Override public void onBackPressed() {
    if (composing || offset > 0) load(composing ? offset : Math.max(0, offset - 20));
    else super.onBackPressed();
  }
}
