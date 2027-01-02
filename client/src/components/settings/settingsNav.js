import {
  Cpu,
  Wrench,
  Volume2,
  Shield,
  Brain,
  Activity,
  Workflow,
  BarChart3,
} from '../common/icons';

/** @typedef {'assistant'|'capabilities'|'voice'|'memory'|'privacy'|'diagnostics'|'usage'|'advanced'} SettingsTabId */

export const LEGACY_TAB_MAP = {
  provider: 'assistant',
  tools: 'capabilities',
  general: 'privacy',
  logs: 'diagnostics',
  voice: 'voice',
  observability: 'diagnostics',
  orchestration: 'advanced',
  connectivity: 'advanced',
  workstream: 'memory',
  sensors: 'memory',
  activity: 'memory',
  tokens: 'usage',
  token_usage: 'usage',
  consumption: 'usage',
};

export const DEFAULT_TAB = 'assistant';

export function normalizeTabId(tab) {
  if (!tab) return DEFAULT_TAB;
  return LEGACY_TAB_MAP[tab] || tab;
}

export function normalizeSubTab(tab, subTab) {
  if (tab === 'memory') {
    if (subTab === 'sensors' || subTab === 'activity' || subTab === 'workstream') return 'sensors';
    return subTab || 'general';
  }
  if (tab === 'diagnostics') {
    if (subTab === 'observability' || subTab === 'tracing') return 'tracing';
    if (subTab === 'logs') return 'logs';
    return subTab || 'logs';
  }
  if (tab === 'advanced') {
    if (subTab === 'connectivity' || subTab === 'remote') return 'remote';
    if (subTab === 'orchestration') return 'orchestration';
    return subTab || 'orchestration';
  }
  if (tab === 'capabilities') {
    if (subTab === 'builtin' || subTab === 'browser' || subTab === 'mcp' || subTab === 'external' || subTab === 'skills') return subTab;
    return subTab || 'builtin';
  }
  return subTab || null;
}

export const SETTINGS_NAV_GROUPS = [
  {
    id: 'core',
    label: 'Core',
    tabs: [
      { id: 'assistant', label: 'Assistant', icon: Cpu },
      { id: 'capabilities', label: 'Tools & APIs', icon: Wrench },
      { id: 'voice', label: 'Voice', icon: Volume2 },
      { id: 'memory', label: 'Memory', icon: Brain },
    ],
  },
  {
    id: 'system',
    label: 'System',
    tabs: [
      { id: 'usage', label: 'Token Usage', icon: BarChart3 },
      { id: 'privacy', label: 'Privacy & system', icon: Shield },
      { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
    ],
  },
  {
    id: 'advanced',
    label: 'Advanced',
    tabs: [{ id: 'advanced', label: 'Advanced', icon: Workflow }],
  },
];

export const MEMORY_SUB_TABS = [
  { id: 'general', label: 'Search & Knowledge' },
  { id: 'sensors', label: 'Activity Sensors' },
];

export const DIAGNOSTICS_SUB_TABS = [
  { id: 'usage', label: 'Token Usage', description: 'Day-to-day token consumption and stats' },
  { id: 'logs', label: 'Logs', description: 'Local backend log output' },
  { id: 'tracing', label: 'Tracing', description: 'Optional LangSmith cloud tracing' },
];

export const ADVANCED_SUB_TABS = [
  { id: 'orchestration', label: 'Orchestration' },
  { id: 'remote', label: 'Connections' },
];

export const CAPABILITY_SUB_TABS = [
  { id: 'builtin', label: 'Built-in Tools' },
  { id: 'connectors', label: 'Connectors & Plugins' },
  { id: 'browser', label: 'Browser Engine' },
  { id: 'mcp', label: 'MCP Servers' },
  { id: 'external', label: 'External APIs' },
  { id: 'skills', label: 'Skill Library' },
];

/** Search index: query tokens → tab (+ optional subTab) */
export const SETTINGS_SEARCH_INDEX = [
  { terms: ['token', 'tokens', 'token usage', 'token consumption', 'usage', 'cost', 'daily tokens', 'day to day', 'consumption', 'daily usage', 'prompt tokens', 'completion tokens'], tab: 'usage' },
  { terms: ['assistant', 'provider', 'llm', 'gemini', 'groq', 'openai', 'ollama', 'vertex', 'rie', 'api key', 'model'], tab: 'assistant' },
  { terms: ['tools', 'capabilities', 'builtin', 'terminal', 'mouse', 'keyboard', 'desktop', 'mcp', 'external api'], tab: 'capabilities' },
  { terms: ['skills', 'rules', 'instructions', 'skill library'], tab: 'capabilities', subTab: 'skills' },
  { terms: ['tavily', 'brave', 'duckduckgo', 'internet search', 'web search', 'web search provider'], tab: 'memory', subTab: 'general' },
  { terms: ['web search tool'], tab: 'capabilities', subTab: 'builtin' },
  { terms: ['voice', 'tts', 'speech', 'edge tts', 'orpheus', 'voice reply', 'speaker identification', 'speaker id', 'voice profile', 'enroll voice', 'identify voice'], tab: 'voice' },
  { terms: ['memory', 'embedding', 'ltm', 'bundled', 'nomic'], tab: 'memory', subTab: 'general' },
  { terms: ['privacy', 'security', 'hitl', 'terminal restrictions', 'location', 'share location', 'gps', 'kiosk', 'kiosk overlay'], tab: 'privacy' },
  { terms: ['auto-start', 'autostart', 'launch', 'about', 'docs', 'documentation', 'update', 'check for updates', 'version', 'software update'], tab: 'privacy' },
  { terms: ['logs', 'debug', 'system logs'], tab: 'diagnostics', subTab: 'logs' },
  { terms: ['langsmith', 'tracing', 'observability', 'trace'], tab: 'diagnostics', subTab: 'tracing' },
  { terms: ['orchestration', 'planner', 'solo', 'team', 'agent mode'], tab: 'advanced', subTab: 'orchestration' },
  { terms: ['connectivity', 'ngrok', 'pairing', 'remote', 'friends', 'tunnel'], tab: 'advanced', subTab: 'remote' },
  { terms: ['workstream', 'activity', 'sensors', 'window focus', 'idle', 'clipboard', 'browser extension', 'ide', 'terminal', 'session aggregation', 'activity memory', 'control center'], tab: 'memory', subTab: 'sensors' },
];

export function searchSettings(query) {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  for (const entry of SETTINGS_SEARCH_INDEX) {
    if (entry.terms.some((t) => t.includes(q) || q.includes(t))) {
      return { tab: entry.tab, subTab: entry.subTab || null };
    }
  }
  for (const group of SETTINGS_NAV_GROUPS) {
    for (const tab of group.tabs) {
      if (tab.label.toLowerCase().includes(q) || tab.id.includes(q)) {
        return { tab: tab.id, subTab: null };
      }
    }
  }
  return null;
}

export function filterNavGroups(query) {
  const q = query.trim().toLowerCase();
  if (!q) return SETTINGS_NAV_GROUPS;
  const match = searchSettings(q);
  if (match) {
    return SETTINGS_NAV_GROUPS.map((g) => ({
      ...g,
      tabs: g.tabs.filter((t) => t.id === match.tab),
    })).filter((g) => g.tabs.length > 0);
  }
  return SETTINGS_NAV_GROUPS.map((g) => ({
    ...g,
    tabs: g.tabs.filter(
      (t) => t.label.toLowerCase().includes(q) || t.id.includes(q)
    ),
  })).filter((g) => g.tabs.length > 0);
}
