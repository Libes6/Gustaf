# Control your Mac

An agent in a thread you allow can see your Mac's screen and use its mouse and keyboard: open an
app, type, click, scroll, and take a new screenshot to check the result. It works only through the
Gustaf desktop app on macOS 14 or later, for the Mac that app runs on. An environment on another
machine, such as a VPS, or a Windows or Linux computer, shows that control is not available there.

Control always acts on the Mac that runs the environment, whichever device you work from. From a
phone or a browser on another computer you can follow and stop a session, but turning the feature
on and granting macOS permissions need someone at the Mac.

Only one thread controls the Mac at a time, across every environment and Gustaf window on it.

## Turning it on

1. Open the thread and click **Control Mac** (the monitor icon) in its header.
2. Click **Allow this thread**. The first time, a Gustaf dialog appears on the Mac; only someone
   sitting at it can allow it. Later threads skip that dialog.
3. If Gustaf lacks a macOS permission, the panel names the missing one. Click **Open settings**
   next to it and switch Gustaf on under **System Settings › Privacy & Security** (**Screen
   Recording** or **Accessibility**). macOS may show its own prompt for the same permission; it
   leads to the same switch. The panel notices the change within a few seconds; then click
   **Allow this thread** again.
4. Ask the agent to do the task, for example "Open TextEdit, type a short note and save it to
   Desktop/test".

When Gustaf already has both permissions, step 3 never appears.

**Settings › Control Mac** shows the same state in one place: the switch for the feature, whether
each macOS permission is granted, and which thread controls the Mac now, with a **Stop** button.

Any agent that can call Gustaf’s MCP tools and see images in tool results can try control.
At the start of a session the agent reads five digits from a generated image before receiving
screen contents or sending input. You never need to supply the digits.

A floating preview on the Mac shows the active app window and marks clicks. It follows a
background action for four seconds. Drag the header to move it, resize at the edges, or use
the chevron to collapse it. The red stop button ends control. Preview frames stay on the Mac.

macOS ties these permissions to the Gustaf app. If macOS asks again after an update, or the panel
still asks for a permission that looks granted, remove the Gustaf entries from the list with **−**
and click **Open settings** again. If macOS offers to quit and reopen Gustaf after you grant
Screen Recording, you only need to when the panel still asks for it.

## Stopping

Any of these ends control at once. Nothing the agent asked for after that runs, and no key or
button stays pressed:

- **Stop** in the thread header, in any thread, on desktop or web.
- **Stop** in the thread or in the environment's settings on your phone, over any connection to
  the environment.
- **Stop control** in the Mac's menu bar, or the emergency shortcut **⌃⌥⌘⎋** (Control-Option-
  Command-Escape), which works even when Gustaf is not in front.
- Stopping, archiving or deleting the thread that controls the Mac.

When the agent finishes, it pauses capture and the microphone. The thread keeps its permission
and reserves this Mac until you stop control. A fresh screenshot resumes the session. Predictable
actions in one window can run in groups of up to 12 with one final screenshot.

Control also ends when Gustaf quits or a permission is turned off. It never resumes by itself: to
continue, allow the thread again. **Turn off on the Mac** in the same panel switches the feature
off until someone at the Mac turns it back on.

## Live screen and voice

Ask the agent to use Live screen checks while you work. The Mac keeps the latest frame locally.
The agent sees a frame only when it asks for one. Compact checks limit the longest edge to 768
pixels and can skip an unchanged image.

1. In the Mac menu bar, open **Agent controls Mac** and choose **Start or stop sharing speech
   with this thread**. Confirm your identity on the Mac and grant microphone and speech access.
2. Speak in the desktop app's language. The Mac needs on-device speech recognition for that
   language. Live checks can share a partial transcript with your provider while you speak.
   Audio stays on the Mac. The agent must still be making Live checks to receive your words.
3. Choose the same menu item to turn off the microphone. Regular screenshots, 30 seconds without
   a Live check, locking the screen, or ending control stop Live. If recognition ends, start
   sharing again from the menu.

You can also ask the agent to press a named button or replace a text field in a running
background app. The app must expose one matching accessible control. Gustaf does not move
the pointer or switch apps to complete a failed background command.

## What the agent cannot do

A locked screen, a password field, and some system dialogs are off limits; the agent is told to
ask you to handle them. While a thread controls the Mac, a second thread is refused until you
stop the first.

### Optional local visual model

For predictable actions, ask the agent to batch them in one window. With a freehand drawing tool
selected, it can draw several ovals in one pass. For positions that depend on the next image,
a local vision model can choose one pointer action per target, up to four targets. The agent
specifies the allowed action and rectangle for each target. Check the final image before continuing.

To opt in, start a trusted OpenAI-compatible vision server on a private Unix socket and launch
Gustaf with `GUSTAF_COMPUTER_SOCKET` set to its absolute path. The server must accept the
model alias `local` at `/v1/chat/completions`. It receives full display images and task text
when the agent requests local visual actions. The rectangle limits input, not image visibility.
Use an offline server that does not log requests. Unset the variable and restart to disconnect it.

### React to a visible target

For a reversible response in one stable window, ask the agent to watch an area and click
or draw an oval when a condition matches. For example, ask it to watch the empty squares
of a white board for a dark X and draw one O in response. Keep grid lines outside the
watched areas. It can also recognize a mostly dark or light rectangle. An existing match
can trigger immediately. Each call checks up to 12 alternatives and ends after one response,
an ambiguous match, a window change or at most 20 seconds. The check runs on the Mac
without a model call. Stop control to cancel it.

For a short sequence in one window, give the agent the visible control names and the order to
press them. Gustaf can locate up to four labels locally. It looks for exact text inside the
specified area using fast Mac text recognition for ASCII labels and Accessibility for other
labels. Use visible, unique, non-sensitive controls. A text match alone cannot establish that
the text is a button.

An observation can also wait for a change relative to the first watched frame. A change alone
never clicks anything. It supplies a new image for the next local decision. The agent can
ask for the time from a matching frame to detection and from detection to mouse-down.
These intervals exclude time waiting for the user, and do not measure the app's redraw.

For a short workflow in one window, ask the agent to use a local objective. Specify which reversible buttons it may press and what should appear when finished. Gustaf checks the screen between presses and uses each label at most once. If several allowed buttons appear together, the local model chooses among them. Without a local model the workflow stops there. Use distinct labels and a narrow screen region. English text is matched visually, and other languages need accessible controls. Check the final screenshot before continuing.

For native navigation, ask for a live task with a final label that appears only on the destination screen. Include that label in the permitted area. Gustaf checks it again after capturing the final screen. A missing target leaves the task unconfirmed.

If you don't know the intermediate button names, you can ask the local pilot to discover them. Use a small area containing only reversible navigation buttons. The local model chooses from the visible button names macOS reports for that area, up to four times. Gustaf rechecks the window, the button list and the selected button before pressing it. A visible heading or static label can confirm completion. Custom controls, animated views and dialogs may interrupt navigation. Keep purchases, deletion and other sensitive controls outside the area.

For a changing canvas or custom interface, ask for a live visual task. Specify a small safe area, one action kind (click, drag or draw an oval), an action limit and a time limit. The local model sees changed images of that area and can wait for another change. It may misread small controls. Keep sensitive controls outside the area and check the final screen. A task ends after at most 24 actions or 60 seconds. For a fixed panel, supply the ordered native button labels in the interface language. Gustaf locates and checks each button before clicking it. Include the result display in the screenshot. Finishing a sequence confirms dispatch only, so verify the result separately. Use Stop to interrupt it.

## Install the optional local pilot

On an Apple silicon Mac, install Qwen3-VL-2B once for local visual decisions and automatic navigation. Standard screen control works without it. The files use about 2.2 GB outside the app and survive updates. This runs a local llama.cpp server when Gustaf starts. The main agent can still receive screenshots through MCP.

Quit Gustaf and paste this block into Terminal. It downloads the pinned ggml-org files, verifies SHA-256 before extracting anything and leaves an existing installation alone.

```bash
(
  set -eu
  test "$(uname -sm)" = "Darwin arm64"
  root="$HOME/Library/Application Support/Gustaf"
  mkdir -p "$root"
  if test -e "$root/pilot"; then echo "Already present: $root/pilot"; exit 0; fi
  tmp=$(mktemp -d "$root/.pilot.XXXXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  cd "$tmp"
  base=https://huggingface.co/ggml-org/Qwen3-VL-2B-Instruct-GGUF/resolve/ea6a11058182570be6436b9a2e4ee7f7b49f908d
  for file in Qwen3-VL-2B-Instruct-Q8_0.gguf mmproj-Qwen3-VL-2B-Instruct-Q8_0.gguf; do
    curl -fL --retry 3 -o "$file" "$base/$file"
  done
  curl -fL --retry 3 -o runtime.tgz https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-macos-arm64.tar.gz
  shasum -a 256 -c <<'HASHES'
b7802e29f71a9e5b5e3f83f613df898a2204342dcea71a231ea501d481813c39  Qwen3-VL-2B-Instruct-Q8_0.gguf
69066c8f279ec85ff48ab4059f6ebba0d2932ca57667f2bbdac7d9805bca9e7b  mmproj-Qwen3-VL-2B-Instruct-Q8_0.gguf
284cb96e84cfe0102c3d47f0f28fca7098fb5c35aa320a63e8f349e44d2a332f  runtime.tgz
HASHES
  tar -xzf runtime.tgz
  test -x llama-b13358/llama-server
  rm runtime.tgz
  cd "$root"
  mv "$tmp" pilot
)
```

Reopen Gustaf and allow Mac control in your chat. To disable local inference, quit Gustaf and move the pilot folder out of ~/Library/Application Support/Gustaf before restarting.
