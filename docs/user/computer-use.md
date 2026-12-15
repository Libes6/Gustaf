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
- The agent finishing and handing control back.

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
