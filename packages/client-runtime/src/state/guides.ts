import type { AchievementId } from "@t3tools/contracts";
import { msg } from "gt-i18n";

interface GuideDefinition {
  readonly id: string;
  readonly title: string;
  readonly why: string;
  readonly steps: readonly string[];
  readonly settingsRoute?: `/${string}`;
  readonly achievementId?: AchievementId;
  readonly docsPage?: `${string}.md`;
}

export const GUIDE_CATALOG = [
  {
    id: "phone",
    title: msg("Use Gustaf from your phone"),
    why: msg("Check on your agents and answer them while away from your computer."),
    steps: [
      msg(
        "On your computer, open Settings → Sharing & access. If prompted, sign in and select Register this computer under Account.",
      ),
      msg("Under Any network (Gustaf relay), select Connect a device."),
      msg("In the Gustaf app on your phone, choose Add environment and scan the QR code."),
      msg("Compare the safety codes on both devices, then choose Allow device on your computer."),
    ],
    settingsRoute: "/settings/access",
    achievementId: "mobile_paired",
    docsPage: "remote-access.md",
  },
  {
    id: "mcp",
    title: msg("Give an agent access to an MCP tool"),
    why: msg("Connect a service so your agent can use tools it provides."),
    steps: [
      msg("Open Settings → MCP and choose Add server."),
      msg("Enter the connection details from the service and choose Add server to save it."),
      msg("Open a thread on the same computer and find Tools in Thread details."),
      msg(
        "Turn on the switch for the server before sending your next message. If the agent is busy, let it finish first.",
      ),
    ],
    settingsRoute: "/settings/mcp",
    achievementId: "plugged_in",
    docsPage: "composer.md",
  },
  {
    id: "limits",
    title: msg("Check your AI subscription limits"),
    why: msg("See how much of your Codex, Claude or Gemini allowance is left."),
    steps: [
      msg("Open Usage from the sidebar and choose Limits."),
      msg("Find your account to see the reported limits and any reset times."),
      msg(
        "If Gemini is missing, check that you are signed in to the Antigravity CLI and that Settings → Labs → Track Gemini usage is on. It is on by default.",
      ),
    ],
    settingsRoute: "/usage",
    docsPage: "usage.md",
  },
  {
    id: "worktree",
    title: msg("Give a thread its own working folder"),
    why: msg("Let an agent change files without editing the folder you are working in."),
    steps: [
      msg("Start a new thread in a project that uses Git."),
      msg(
        "In the branch toolbar, switch from Current checkout to New worktree and choose the branch to start from.",
      ),
      msg(
        "Send your first message. Gustaf creates the separate working folder as the thread starts.",
      ),
    ],
    settingsRoute: "/settings/worktrees",
    achievementId: "worktree_created",
    docsPage: "thread-sidebar.md",
  },
  {
    id: "schedule",
    title: msg("Run a task on a schedule"),
    why: msg(
      "Have Gustaf send a prompt automatically, even with the app window closed if the host is still running.",
    ),
    steps: [
      msg("Open Settings → Scheduled tasks and choose New task."),
      msg("Choose where the task should run and enter what the agent should do in Prompt."),
      msg("Under Schedule, choose when it should run, then select Create task."),
      msg("Open the saved task and select Run now if you want to check it right away."),
    ],
    settingsRoute: "/settings/scheduled-tasks",
    achievementId: "scheduled_task_ran",
    docsPage: "workflows.md",
  },
  {
    id: "handoff",
    title: msg("Continue a thread with another provider"),
    why: msg("Switch agents and let Gustaf share the relevant conversation so you can keep going."),
    steps: [
      msg("In Settings → Providers, make sure the provider you want to switch to is ready to use."),
      msg("Open an existing thread and wait for the current reply to finish."),
      msg(
        "Use the model picker next to the message box to choose a model from the other provider, then send your next message.",
      ),
    ],
    settingsRoute: "/settings/providers",
    achievementId: "provider_handoff",
    docsPage: "portable-handoffs.md",
  },
  {
    id: "browser",
    title: msg("Preview your app in Gustaf"),
    why: msg("Look at the page you are building alongside your conversation."),
    steps: [
      msg("Open the thread where you are working on the app."),
      msg("In the panel beside the thread, choose Add panel surface, then Browser."),
      msg(
        "Enter the address in the browser bar. If your project has a server listed in Thread details, you can select it there to open it directly.",
      ),
    ],
    settingsRoute: "/settings/browser",
    achievementId: "preview_browser",
    docsPage: "thread-sidebar.md",
  },
  {
    id: "secrets",
    title: msg("Give an agent a password or token securely"),
    why: msg(
      "Share a credential through a secure form instead of pasting it into the conversation.",
    ),
    steps: [
      msg("Ask the agent to request the credential through a secret request card."),
      msg(
        "Wait for the card and enter the credential in its field. If a password manager is already configured, you can choose it and enter a reference instead.",
      ),
      msg("Select Save securely to let the agent continue."),
    ],
    docsPage: "secrets.md",
  },
  {
    id: "rollback",
    title: msg("Go back to an earlier point in a thread"),
    why: msg("Retry a request, with the option to restore files in a separate working folder."),
    steps: [
      msg(
        "Find the message you want to redo and choose Edit from here if that action is available.",
      ),
      msg(
        "Choose Revert and keep changes to keep your files, or Revert files too to restore them to before that message when offered. This also undoes your own file edits.",
      ),
      msg("Edit the restored prompt in the message box and send it again."),
    ],
    achievementId: "checkpoint_rollback",
    docsPage: "composer.md",
  },
  {
    id: "fork",
    title: msg("Try a different approach in a copy of a thread"),
    why: msg("Start a separate conversation from an earlier reply and keep the original thread."),
    steps: [
      msg("Find the assistant reply you want to start from in an existing thread."),
      msg("Choose Fork from this response under the reply if the action is available."),
      msg("Send your new instructions in the thread that opens."),
    ],
    achievementId: "thread_fork",
    docsPage: "achievements.md",
  },
] as const satisfies readonly GuideDefinition[];

export type GuideId = (typeof GUIDE_CATALOG)[number]["id"];
export type Guide = GuideDefinition & {
  readonly id: GuideId;
  readonly settingsRoute?: Extract<
    (typeof GUIDE_CATALOG)[number],
    { settingsRoute: string }
  >["settingsRoute"];
};
