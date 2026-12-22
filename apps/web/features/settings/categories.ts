import type { Permission } from "@kazusa/client";
import {
  AudioLinesIcon,
  BoxesIcon,
  ChartColumnIcon,
  CircleArrowUpIcon,
  HistoryIcon,
  MessagesSquareIcon,
  PaletteIcon,
  PlugIcon,
  GlobeIcon,
  SlidersHorizontalIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { AppearanceSettings } from "./appearance-settings";
import { ChatAppsSettings } from "./chat-apps-settings";
import { ConnectionSettings } from "./connection-settings";
import { ContextSettings } from "./context-settings";
import { GeneralSettings } from "./general-settings";
import { ModelSettings } from "./model-settings";
import { StateSettings } from "./state-settings";
import { UpdateSettings } from "./update-settings";
import { UsageSettings } from "./usage-settings";
import { VoiceSettings } from "./voice-settings";

export type SettingsGroupId = "app" | "world" | "system";

export interface SettingsCategoryItem {
  readonly id: string;
  readonly group: SettingsGroupId;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIcon;
  readonly component: ComponentType;
  readonly requiresPermission?: Permission;
  readonly requiresMaintain?: boolean;
}

export const SETTINGS_GROUP_LABELS: Record<SettingsGroupId, string> = {
  app: "应用",
  world: "世界",
  system: "系统",
};

export const SETTINGS_GROUP_ORDER: readonly SettingsGroupId[] = [
  "app",
  "world",
  "system",
];

export const SETTINGS_ITEMS: readonly SettingsCategoryItem[] = [
  {
    id: "connection",
    group: "app",
    label: "连接",
    description: "服务器状态和网关地址",
    icon: PlugIcon,
    component: ConnectionSettings,
  },
  {
    id: "appearance",
    group: "app",
    label: "外观",
    description: "明暗模式和配色方案",
    icon: PaletteIcon,
    component: AppearanceSettings,
  },
  {
    id: "general",
    group: "world",
    label: "常规",
    description: "名称、控制台与新游戏",
    icon: GlobeIcon,
    requiresPermission: "manage",
    component: GeneralSettings,
  },
  {
    id: "models",
    group: "world",
    label: "模型",
    description: "聊天、决策与记忆模型",
    icon: BoxesIcon,
    requiresPermission: "manage",
    component: ModelSettings,
  },
  {
    id: "voice",
    group: "world",
    label: "语音",
    description: "语音模型和朗读语言",
    icon: AudioLinesIcon,
    requiresPermission: "manage",
    component: VoiceSettings,
  },
  {
    id: "context",
    group: "world",
    label: "上下文",
    description: "记忆窗口和提示词限制",
    icon: HistoryIcon,
    requiresPermission: "manage",
    component: ContextSettings,
  },
  {
    id: "states",
    group: "world",
    label: "状态变量",
    description: "角色和世界的变量",
    icon: SlidersHorizontalIcon,
    requiresPermission: "manage",
    component: StateSettings,
  },
  {
    id: "chat-apps",
    group: "world",
    label: "聊天应用",
    description: "Discord 机器人和已关联频道",
    icon: MessagesSquareIcon,
    requiresPermission: "play",
    component: ChatAppsSettings,
  },
  {
    id: "usage",
    group: "system",
    label: "用量",
    description: "Token 用量和预估费用",
    icon: ChartColumnIcon,
    requiresPermission: "manage",
    component: UsageSettings,
  },
  {
    id: "updates",
    group: "system",
    label: "更新",
    description: "Kazusa 与世界版本",
    icon: CircleArrowUpIcon,
    requiresPermission: "manage",
    requiresMaintain: true,
    component: UpdateSettings,
  },
];

export const DEFAULT_SETTINGS_TAB = "connection";

export function filterAllowedCategories(
  hasPermission: (permission: Permission) => boolean,
  canMaintain: boolean,
): SettingsCategoryItem[] {
  return SETTINGS_ITEMS.filter(
    (item) =>
      (!item.requiresPermission || hasPermission(item.requiresPermission)) &&
      (!item.requiresMaintain || canMaintain),
  );
}
