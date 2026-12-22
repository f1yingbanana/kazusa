"use client";

import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useVoiceSettings } from "@/hooks/use-model-roles";
import { useModels } from "@/hooks/use-models";
import {
  setPalette,
  setThemeMode,
  setTranslateDirectMessages,
  setTranslateSceneSubtitles,
  usePalettePreference,
  useThemeMode,
  useTranslateDirectMessages,
  useTranslateSceneSubtitles,
  type ThemeMode,
} from "@/lib/state/preferences-store";
import { PaletteSwatch } from "@/ui/palette-swatch";
import { PALETTES, type Palette } from "@/ui/palettes";
import { RadioList, RadioOption } from "@/ui/radio-list";
import { Segmented, SegmentedItem } from "@/ui/segmented";
import { SettingsPage, SettingsSection } from "@/ui/settings";

const MODES: readonly {
  readonly value: ThemeMode;
  readonly label: string;
  readonly icon: typeof MonitorIcon;
}[] = [
  { value: "system", label: "系统", icon: MonitorIcon },
  { value: "light", label: "浅色", icon: SunIcon },
  { value: "dark", label: "深色", icon: MoonIcon },
];

export function AppearanceSettings() {
  const mode = useThemeMode();
  const palette = usePalettePreference();
  const translateDirect = useTranslateDirectMessages();
  const translateScene = useTranslateSceneSubtitles();
  const translationSettings = useVoiceSettings();
  const chatModels = useModels();
  const translationModel =
    translationSettings.data?.translationModel ?? chatModels.data?.current;

  return (
    <SettingsPage title="外观" description="调整当前浏览器的明暗模式和配色。">
      <SettingsSection
        title="颜色模式"
        description="跟随设备设置，或固定使用浅色或深色模式。"
      >
        <Segmented<ThemeMode>
          aria-label="颜色模式"
          value={mode}
          onValueChange={(next) => {
            if (next) setThemeMode(next);
          }}
          className="self-start"
        >
          {MODES.map((entry) => {
            const Icon = entry.icon;
            return (
              <SegmentedItem key={entry.value} value={entry.value}>
                <span className="inline-flex items-center gap-1.5">
                  <Icon aria-hidden className="size-3.5" />
                  {entry.label}
                </span>
              </SegmentedItem>
            );
          })}
        </Segmented>
      </SettingsSection>

      <SettingsSection
        title="配色方案"
        description="第一种颜色用于界面结构，第二种用于高亮和在线状态。"
      >
        <div className="rounded-2xl bg-ui-ground p-3 inset-ring inset-ring-ui-line">
          <RadioList<Palette>
            label="配色方案"
            value={palette}
            onValueChange={(next) => setPalette(next)}
          >
            {PALETTES.map((entry) => (
              <RadioOption
                key={entry.value}
                value={entry.value}
                label={entry.label}
                hint={entry.hint}
                leading={<PaletteSwatch palette={entry.value} size="lg" />}
              />
            ))}
          </RadioList>
        </div>
      </SettingsSection>
      <SettingsSection
        title="自动翻译"
        description={
          translationModel
            ? `开启后，原文会发送给 ${translationModel} 生成简体中文译文。选择云端模型时，原文会发送到模型服务商。`
            : "开启后，原文会发送给当前翻译模型。未选翻译模型时使用世界聊天模型。"
        }
      >
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={translateDirect}
            onChange={(event) =>
              setTranslateDirectMessages(event.target.checked)
            }
          />
          显示私信译文
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={translateScene}
            onChange={(event) =>
              setTranslateSceneSubtitles(event.target.checked)
            }
          />
          显示场景中文字幕
        </label>
      </SettingsSection>
    </SettingsPage>
  );
}
