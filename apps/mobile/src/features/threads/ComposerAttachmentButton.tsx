import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useComposerCamera } from "./ComposerCamera";

const ATTACHMENT_MENU_ACTIONS: MenuAction[] = [
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "photos", title: msg("Photo Library"), image: "photo" },
  { id: "files", title: msg("Choose Files"), image: "folder" },
];

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly supportsVideo?: boolean;
  readonly onPickMedia: (source?: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const { camera, captureMedia } = useComposerCamera();
  const button = (
    <Pressable
      accessibilityLabel={gt("Add attachment")}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
      onPress={props.supportsFiles ? undefined : () => void props.onPickMedia()}
    >
      <SymbolView
        name="plus"
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  if (props.disabled || !props.supportsFiles) {
    return button;
  }

  return (
    <>
      {camera}
      <Menu
        accessible
        accessibilityLabel={gt("Add attachment")}
        accessibilityRole="button"
        actions={ATTACHMENT_MENU_ACTIONS.map((action) => ({
          ...action,
          title: m(
            action.id === "camera" && props.supportsVideo
              ? msg("Take Photo or Video")
              : action.title,
          ),
        }))}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "camera") {
            void props.onPickMedia({ captureMedia });
          } else if (nativeEvent.event === "photos") {
            void props.onPickMedia("library");
          } else if (nativeEvent.event === "files") {
            void props.onPickFiles();
          }
        }}
      >
        {button}
      </Menu>
    </>
  );
}
