#!/usr/bin/env node
/**
 * Deterministically syncs `data/experience.json` + `data/experience-ui.json`
 * into `index.html` (page title, hero/footer subtitles, and Experience timeline).
 *
 * Usage:
 *   node scripts/sync_experience.mjs          # Updates index.html in place
 *   node scripts/sync_experience.mjs --check  # Exits non-zero if index.html is out of sync
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const experiencePath = path.join(repoRoot, "data", "experience.json");
const uiPath = path.join(repoRoot, "data", "experience-ui.json");
const indexPath = path.join(repoRoot, "index.html");
const articleTemplatePath = path.join(repoRoot, "templates", "article_template.html");

const START_MARKER = "<!-- CAREER_HUB_EXPERIENCE_START -->";
const END_MARKER = "<!-- CAREER_HUB_EXPERIENCE_END -->";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeSortKey(item) {
  if (item.sortKey) return String(item.sortKey);
  const end = String(item.endDate || "").trim().toLowerCase();
  if (end === "present") return "9999-99";
  if (end) return end;
  if (item.startDate) return String(item.startDate).trim();
  if (item.date) return String(item.date).trim();
  return "0000-00";
}

function buildMilestones(experience, ui) {
  const workOverrides = ui.work || {};
  const eduOverrides = ui.education || {};
  const milestones = [];

  for (const w of experience.work || []) {
    const key = `${w.organization}|${w.title}`;
    const ov = workOverrides[key] || {};
    milestones.push({
      title: ov.displayTitle || w.title || "",
      organization: w.organization || "",
      dateDisplay: ov.dateDisplay || w.dateDisplay || "",
      tech: Array.isArray(ov.tech) ? ov.tech : [],
      sortKey: normalizeSortKey({ ...w, sortKey: ov.sortKey }),
      secondarySort: String(w.startDate || ""),
    });
  }

  for (const e of experience.education || []) {
    const ov = eduOverrides[e.institution] || {};
    const fallbackTitle = e.area || e.degree || "";
    milestones.push({
      title: ov.displayTitle || fallbackTitle,
      organization: e.institution || "",
      dateDisplay: ov.dateDisplay || e.dateDisplay || "",
      tech: Array.isArray(ov.tech) ? ov.tech : [],
      sortKey: normalizeSortKey({ ...e, sortKey: ov.sortKey }),
      secondarySort: String(e.date || ""),
    });
  }

  milestones.sort((a, b) => {
    if (a.sortKey !== b.sortKey) return b.sortKey.localeCompare(a.sortKey);
    return b.secondarySort.localeCompare(a.secondarySort);
  });

  return milestones;
}

function renderCardInner(milestone) {
  const lines = [
    `                                <div>`,
    `                                    <h3 class="experience__title">${escapeHtml(milestone.title)}</h3>`,
    `                                    <span class="experience__subtitle">${escapeHtml(milestone.organization)}</span>`,
    `                                    <div class="experience__calendar">`,
    `                                        <i class="uil uil-calendar-alt"></i>`,
    `                                        ${escapeHtml(milestone.dateDisplay)}`,
    `                                    </div>`,
  ];

  if (milestone.tech.length > 0) {
    lines.push(`                                    <div class="experience__tech-item">`);
    for (const tag of milestone.tech) {
      lines.push(`                                        <span class="experience__tech-bubble">${escapeHtml(tag)}</span>`);
    }
    lines.push(`                                    </div>`);
  }

  lines.push(`                                </div>`);
  return lines.join("\n");
}

function renderTimelineHtml(milestones) {
  const blocks = milestones.map((milestone, idx) => {
    const num = idx + 1;
    const isLeft = idx % 2 === 0;
    const isLast = idx === milestones.length - 1;
    const railLines = [
      `                                <div>`,
      `                                    <span class="experience__rounder"></span>`,
    ];
    if (!isLast) {
      railLines.push(`                                    <span class="experience__line"></span>`);
    }
    railLines.push(`                                </div>`);
    const rail = railLines.join("\n");
    const card = renderCardInner(milestone);

    const body = isLeft
      ? `${card}\n${rail}`
      : `                                <div></div>\n${rail}\n${card}`;

    return [
      `                            <!--==================== EXPERIENCE ${num} ====================-->`,
      `                            <div class="experience__data">`,
      body,
      `                            </div>`,
    ].join("\n");
  });

  return `${START_MARKER}\n${blocks.join("\n\n")}\n                            ${END_MARKER}`;
}

function syncIndexHtml(rawHtml, experience, ui) {
  const titleText = escapeHtml(experience.currentTitle || "Software Engineer");
  let updated = rawHtml;

  const titleRe = /(<title>Jeffrey Patino - )([^<]*)(<\/title>)/;
  const heroRe = /(<(?:p|h3) class="home__subtitle">)([^<]*)(<\/(?:p|h3)>)/;
  const footerRe = /(<span class="footer__subtitle">)([^<]*)(<\/span>)/;

  for (const [label, regex] of [
    ["<title>", titleRe],
    ["home__subtitle", heroRe],
    ["footer__subtitle", footerRe],
  ]) {
    if (!regex.test(updated)) {
      throw new Error(`Expected ${label} pattern not found in index.html`);
    }
    updated = updated.replace(regex, `$1${titleText}$3`);
  }

  const startIdx = updated.indexOf(START_MARKER);
  const endIdx = updated.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(
      `Missing ${START_MARKER} / ${END_MARKER} markers in index.html`,
    );
  }

  const milestones = buildMilestones(experience, ui);
  const rendered = renderTimelineHtml(milestones);
  updated =
    updated.slice(0, startIdx) +
    rendered +
    updated.slice(endIdx + END_MARKER.length);

  return updated;
}

function syncArticleTemplateHtml(rawHtml, experience) {
  const titleText = escapeHtml(experience.currentTitle || "Software Engineer");
  const footerRe = /(<span class="footer__subtitle">)([^<]*)(<\/span>)/;
  if (!footerRe.test(rawHtml)) {
    throw new Error("Expected footer__subtitle pattern not found in templates/article_template.html");
  }
  return rawHtml.replace(footerRe, `$1${titleText}$3`);
}

const checkMode = process.argv.includes("--check");
const experience = JSON.parse(fs.readFileSync(experiencePath, "utf8"));
const ui = fs.existsSync(uiPath)
  ? JSON.parse(fs.readFileSync(uiPath, "utf8"))
  : {};
const originalHtml = fs.readFileSync(indexPath, "utf8");
const nextHtml = syncIndexHtml(originalHtml, experience, ui);

const hasTemplate = fs.existsSync(articleTemplatePath);
const originalTemplate = hasTemplate
  ? fs.readFileSync(articleTemplatePath, "utf8")
  : null;
const nextTemplate =
  hasTemplate && originalTemplate !== null
    ? syncArticleTemplateHtml(originalTemplate, experience)
    : null;

if (checkMode) {
  const outOfSync = [];
  if (originalHtml !== nextHtml) outOfSync.push("index.html");
  if (hasTemplate && originalTemplate !== nextTemplate) {
    outOfSync.push("templates/article_template.html");
  }
  if (outOfSync.length > 0) {
    console.error(
      `${outOfSync.join(", ")} out of sync with data/experience.json. Run \`node scripts/sync_experience.mjs\`.`,
    );
    process.exit(1);
  }
  console.log("index.html and templates/article_template.html match data/experience.json.");
} else {
  let changed = false;
  if (originalHtml !== nextHtml) {
    fs.writeFileSync(indexPath, nextHtml, "utf8");
    console.log("Updated index.html from data/experience.json.");
    changed = true;
  }
  if (hasTemplate && originalTemplate !== nextTemplate && nextTemplate !== null) {
    fs.writeFileSync(articleTemplatePath, nextTemplate, "utf8");
    console.log("Updated templates/article_template.html from data/experience.json.");
    changed = true;
  }
  if (!changed) {
    console.log("index.html and templates/article_template.html are already up to date.");
  }
}
