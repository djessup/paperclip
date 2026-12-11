import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AdapterSkillContext,
  AdapterSkillSnapshot,
} from "@paperclipai/adapter-utils";
import {
  buildPersistentSkillSnapshot,
  ensurePaperclipSkillSymlink,
  readInstalledSkillTargets,
  readPaperclipRuntimeSkillEntries,
  resolveLegacyPaperclipDesiredSkillNames,
} from "@paperclipai/adapter-utils/server-utils";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function getStringEnv(config: Record<string, unknown>): Record<string, string> {
  const raw = config.env;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

export function resolveCopilotSkillsHome(config: Record<string, unknown>): string {
  const env = getStringEnv(config);
  const copilotHome = env.COPILOT_HOME || process.env.COPILOT_HOME;
  if (copilotHome) return path.join(path.resolve(copilotHome), "skills");
  const home = env.HOME || process.env.HOME || os.homedir();
  return path.join(home, ".copilot", "skills");
}

async function buildCopilotSkillSnapshot(config: Record<string, unknown>): Promise<AdapterSkillSnapshot> {
  const availableEntries = await readPaperclipRuntimeSkillEntries(config, moduleDir);
  const desiredSkills = resolveLegacyPaperclipDesiredSkillNames(config, availableEntries);
  const skillsHome = resolveCopilotSkillsHome(config);
  const installed = await readInstalledSkillTargets(skillsHome);
  return buildPersistentSkillSnapshot({
    adapterType: "copilot_cli_external",
    availableEntries,
    desiredSkills,
    installed,
    skillsHome,
    locationLabel: "Copilot personal skills directory",
    missingDetail: "Configured but not linked into the Copilot skills directory.",
    externalConflictDetail: "This Copilot skill name is already occupied by an external installation.",
    externalDetail: "Installed outside Paperclip management.",
  });
}

export async function listCopilotSkills(ctx: AdapterSkillContext): Promise<AdapterSkillSnapshot> {
  return buildCopilotSkillSnapshot(ctx.config);
}

export async function syncCopilotSkills(
  ctx: AdapterSkillContext,
  desiredSkills: string[],
): Promise<AdapterSkillSnapshot> {
  const availableEntries = await readPaperclipRuntimeSkillEntries(ctx.config, moduleDir);
  const desiredSet = new Set([
    ...resolveLegacyPaperclipDesiredSkillNames({}, availableEntries),
    ...desiredSkills,
  ]);
  const skillsHome = resolveCopilotSkillsHome(ctx.config);
  await fs.mkdir(skillsHome, { recursive: true });

  const installed = await readInstalledSkillTargets(skillsHome);
  const availableByRuntimeName = new Map(
    availableEntries.map((entry) => [entry.runtimeName, entry]),
  );

  for (const entry of availableEntries) {
    if (!desiredSet.has(entry.key)) continue;
    const installedEntry = installed.get(entry.runtimeName);
    if (installedEntry && installedEntry.targetPath !== entry.source) continue;
    await ensurePaperclipSkillSymlink(
      entry.source,
      path.join(skillsHome, entry.runtimeName),
    );
  }

  for (const [name, installedEntry] of installed) {
    const available = availableByRuntimeName.get(name);
    if (!available || desiredSet.has(available.key) || installedEntry.targetPath !== available.source) continue;
    await fs.unlink(path.join(skillsHome, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  return buildCopilotSkillSnapshot(ctx.config);
}

export async function ensureCopilotSkillsInjected(
  config: Record<string, unknown>,
): Promise<void> {
  const availableEntries = await readPaperclipRuntimeSkillEntries(config, moduleDir);
  const desiredSkills = new Set(resolveLegacyPaperclipDesiredSkillNames(config, availableEntries));
  if (desiredSkills.size === 0) return;

  const skillsHome = resolveCopilotSkillsHome(config);
  await fs.mkdir(skillsHome, { recursive: true });
  const installed = await readInstalledSkillTargets(skillsHome);

  for (const entry of availableEntries) {
    if (!desiredSkills.has(entry.key)) continue;
    const installedEntry = installed.get(entry.runtimeName);
    if (installedEntry && installedEntry.targetPath !== entry.source) continue;
    try {
      await ensurePaperclipSkillSymlink(
        entry.source,
        path.join(skillsHome, entry.runtimeName),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
