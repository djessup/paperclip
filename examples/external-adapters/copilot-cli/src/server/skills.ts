import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const operationalSkill = "paperclipai/paperclip/paperclip";
const feedbackSkills = [
  "paperclipai/paperclip/complain",
  "paperclipai/paperclip/suggestion-box",
];
const locationLabel = "Copilot personal skills directory";

export interface CopilotSkillContext {
  adapterType: string;
  config: Record<string, unknown>;
}

export interface CopilotSkillSnapshot {
  adapterType: string;
  supported: boolean;
  mode: "persistent";
  desiredSkills: string[];
  desiredSkillEntries: Array<{ key: string; versionId: string | null }>;
  entries: Array<{
    key: string;
    runtimeName: string | null;
    versionId?: string | null;
    currentVersionId?: string | null;
    desired: boolean;
    managed: boolean;
    state: "available" | "installed" | "missing" | "stale" | "external";
    origin?: "company_managed" | "user_installed" | "external_unknown";
    originLabel?: string | null;
    locationLabel?: string | null;
    readOnly?: boolean;
    sourcePath?: string | null;
    targetPath?: string | null;
    detail?: string | null;
  }>;
  warnings: string[];
}

interface RuntimeSkillEntry {
  key: string;
  runtimeName: string;
  source: string;
  versionId: string | null;
  currentVersionId: string | null;
  missing: boolean;
}

interface InstalledSkill {
  targetPath: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeConfiguredSkills(config: Record<string, unknown>): RuntimeSkillEntry[] {
  const raw = config.paperclipRuntimeSkills;
  if (!Array.isArray(raw)) return [];
  const entries: RuntimeSkillEntry[] = [];

  for (const value of raw) {
    if (!isRecord(value)) continue;
    const key = stringValue(value.key ?? value.name);
    const runtimeName = stringValue(value.runtimeName ?? value.name);
    const source = stringValue(value.source);
    if (
      !key ||
      !runtimeName ||
      runtimeName === "." ||
      runtimeName === ".." ||
      /[\\/]/.test(runtimeName) ||
      !path.isAbsolute(source)
    ) {
      continue;
    }
    entries.push({
      key,
      runtimeName,
      source,
      versionId: stringValue(value.versionId) || null,
      currentVersionId: stringValue(value.currentVersionId) || null,
      missing: value.sourceStatus === "missing",
    });
  }
  return entries;
}

async function readdirOrEmpty(directory: string): Promise<import("node:fs").Dirent[]> {
  try {
    return await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function availableSkills(config: Record<string, unknown>): Promise<RuntimeSkillEntry[]> {
  if (Array.isArray(config.paperclipRuntimeSkills)) {
    return normalizeConfiguredSkills(config);
  }

  const roots = [
    stringValue(config.paperclipSkillsDirectory),
    process.env.PAPERCLIP_SKILLS_DIR ?? "",
    path.resolve(moduleDir, "../../../../../skills"),
    path.resolve(moduleDir, "../../skills"),
  ].filter(Boolean);

  for (const candidate of roots) {
    const root = path.resolve(candidate);
    const stat = await fs.stat(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat?.isDirectory()) continue;
    const entries = await readdirOrEmpty(root);
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({
        key: `${operationalSkill.slice(0, operationalSkill.lastIndexOf("/") + 1)}${entry.name}`,
        runtimeName: entry.name,
        source: path.join(root, entry.name),
        versionId: null,
        currentVersionId: null,
        missing: false,
      }));
  }
  return [];
}

function configuredDesiredSkills(config: Record<string, unknown>): string[] {
  const sync = isRecord(config.paperclipSkillSync) ? config.paperclipSkillSync : null;
  const values = sync && Array.isArray(sync.desiredSkills) ? sync.desiredSkills : [];
  const desired = values.flatMap((value) => {
    if (typeof value === "string" && value.trim()) return [value.trim()];
    if (isRecord(value) && typeof value.key === "string" && value.key.trim()) {
      return [value.key.trim()];
    }
    return [];
  });
  return [...new Set(desired)];
}

function resolveDesiredSkills(
  config: Record<string, unknown>,
  available: RuntimeSkillEntry[],
): string[] {
  const desired = configuredDesiredSkills(config);
  const autoInclude = [operationalSkill, ...feedbackSkills].filter((key) =>
    available.some((entry) => entry.key.toLowerCase() === key),
  );
  return [...new Set([...autoInclude, ...desired])];
}

export function resolveCopilotSkillsHome(config: Record<string, unknown>): string {
  const rawEnv = isRecord(config.env) ? config.env : {};
  const configuredHome = stringValue(rawEnv.COPILOT_HOME);
  const copilotHome = configuredHome || process.env.COPILOT_HOME;
  if (copilotHome) return path.join(path.resolve(copilotHome), "skills");
  const configuredUserHome = stringValue(rawEnv.HOME);
  const home = configuredUserHome || process.env.HOME || os.homedir();
  return path.join(home, ".copilot", "skills");
}

async function installedSkills(skillsHome: string): Promise<Map<string, InstalledSkill>> {
  const installed = new Map<string, InstalledSkill>();
  for (const entry of await readdirOrEmpty(skillsHome)) {
    const target = path.join(skillsHome, entry.name);
    if (!entry.isSymbolicLink()) {
      installed.set(entry.name, { targetPath: null });
      continue;
    }
    const link = await fs.readlink(target);
    installed.set(entry.name, {
      targetPath: path.resolve(skillsHome, link),
    });
  }
  return installed;
}

function buildSnapshot(
  adapterType: string,
  desiredSkills: string[],
  available: RuntimeSkillEntry[],
  installed: Map<string, InstalledSkill>,
  skillsHome: string,
): CopilotSkillSnapshot {
  const desired = new Set(desiredSkills);
  const availableByKey = new Map(available.map((entry) => [entry.key, entry]));
  const entries: CopilotSkillSnapshot["entries"] = available.map((entry) => {
    const existing = installed.get(entry.runtimeName);
    const desiredEntry = desired.has(entry.key);
    const targetPath = path.join(skillsHome, entry.runtimeName);
    if (entry.missing) {
      return {
        key: entry.key,
        runtimeName: entry.runtimeName,
        versionId: entry.versionId,
        currentVersionId: entry.currentVersionId,
        desired: desiredEntry,
        managed: true,
        state: "missing",
        sourcePath: null,
        targetPath,
        detail: "The configured Paperclip skill source is missing.",
        origin: "company_managed",
        originLabel: "Company-managed",
        locationLabel,
        readOnly: false,
      };
    }
    if (existing?.targetPath === entry.source) {
      return {
        key: entry.key,
        runtimeName: entry.runtimeName,
        versionId: entry.versionId,
        currentVersionId: entry.currentVersionId,
        desired: desiredEntry,
        managed: true,
        state: desiredEntry ? "installed" : "stale",
        sourcePath: entry.source,
        targetPath,
        detail: "Linked by Paperclip.",
        origin: "company_managed",
        originLabel: "Company-managed",
        locationLabel,
        readOnly: false,
      };
    }
    if (existing) {
      return {
        key: entry.key,
        runtimeName: entry.runtimeName,
        versionId: entry.versionId,
        currentVersionId: entry.currentVersionId,
        desired: desiredEntry,
        managed: false,
        state: "external",
        sourcePath: entry.source,
        targetPath,
        detail: "This Copilot skill name is already in use by another installation.",
        origin: "user_installed",
        originLabel: "User-installed",
        locationLabel,
        readOnly: true,
      };
    }
    return {
      key: entry.key,
      runtimeName: entry.runtimeName,
      versionId: entry.versionId,
      currentVersionId: entry.currentVersionId,
      desired: desiredEntry,
      managed: false,
      state: desiredEntry ? "missing" : "available",
      sourcePath: entry.source,
      targetPath,
      detail: desiredEntry ? "Configured but not linked into Copilot." : null,
      origin: "company_managed",
      originLabel: "Company-managed",
      locationLabel,
      readOnly: false,
    };
  });

  const warnings: string[] = [];
  for (const skill of desiredSkills) {
    if (availableByKey.has(skill)) continue;
    warnings.push(`Desired skill "${skill}" is not available from Paperclip.`);
    entries.push({
      key: skill,
      runtimeName: null,
      desired: true,
      managed: true,
      state: "missing",
      sourcePath: null,
      targetPath: null,
      detail: "Paperclip cannot find this skill in its runtime skills directory.",
      origin: "external_unknown",
      originLabel: "External or unavailable",
      readOnly: false,
    });
  }
  for (const [name, existing] of installed) {
    if (available.some((entry) => entry.runtimeName === name)) continue;
    entries.push({
      key: name,
      runtimeName: name,
      desired: false,
      managed: false,
      state: "external",
      origin: "user_installed",
      originLabel: "User-installed",
      locationLabel,
      readOnly: true,
      sourcePath: null,
      targetPath: existing.targetPath ?? path.join(skillsHome, name),
      detail: "Installed outside Paperclip management.",
    });
  }
  entries.sort((left, right) => left.key.localeCompare(right.key));

  return {
    adapterType,
    supported: true,
    mode: "persistent",
    desiredSkills,
    desiredSkillEntries: desiredSkills.map((key) => ({
      key,
      versionId: availableByKey.get(key)?.versionId ?? null,
    })),
    entries,
    warnings,
  };
}

export async function listCopilotSkills(
  ctx: CopilotSkillContext,
): Promise<CopilotSkillSnapshot> {
  const available = await availableSkills(ctx.config);
  const desired = resolveDesiredSkills(ctx.config, available);
  const skillsHome = resolveCopilotSkillsHome(ctx.config);
  return buildSnapshot(
    ctx.adapterType,
    desired,
    available,
    await installedSkills(skillsHome),
    skillsHome,
  );
}

export async function syncCopilotSkills(
  ctx: CopilotSkillContext,
  desiredSkills: string[],
): Promise<CopilotSkillSnapshot> {
  const available = await availableSkills(ctx.config);
  const desired = new Set([
    ...resolveDesiredSkills({}, available),
    ...desiredSkills.map((skill) => skill.trim()).filter(Boolean),
  ]);
  const skillsHome = resolveCopilotSkillsHome(ctx.config);
  await fs.mkdir(skillsHome, { recursive: true });

  const installed = await installedSkills(skillsHome);
  const availableByName = new Map(available.map((entry) => [entry.runtimeName, entry]));
  for (const entry of available) {
    if (!desired.has(entry.key) || entry.missing) continue;
    const existing = installed.get(entry.runtimeName);
    if (existing && existing.targetPath !== entry.source) continue;
    if (!existing) await fs.symlink(entry.source, path.join(skillsHome, entry.runtimeName));
  }
  for (const [name, existing] of installed) {
    const entry = availableByName.get(name);
    if (!entry || desired.has(entry.key) || existing.targetPath !== entry.source) continue;
    await fs.unlink(path.join(skillsHome, name));
  }
  return listCopilotSkills({
    ...ctx,
    config: {
      ...ctx.config,
      paperclipSkillSync: { desiredSkills: [...desired] },
    },
  });
}

export async function ensureCopilotSkillsInjected(
  config: Record<string, unknown>,
): Promise<void> {
  const available = await availableSkills(config);
  const desired = new Set(resolveDesiredSkills(config, available));
  const skillsHome = resolveCopilotSkillsHome(config);
  await fs.mkdir(skillsHome, { recursive: true });
  const installed = await installedSkills(skillsHome);
  for (const entry of available) {
    if (!desired.has(entry.key) || entry.missing) continue;
    const existing = installed.get(entry.runtimeName);
    if (existing && existing.targetPath !== entry.source) continue;
    if (!existing) await fs.symlink(entry.source, path.join(skillsHome, entry.runtimeName));
  }
}
