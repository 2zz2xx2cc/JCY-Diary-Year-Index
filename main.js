/*
 * Diary Year Index Plugin
 * 当在日记目录下创建新日记文件时，自动在「日记/日记逻辑仓」中对应年份文件里
 * 插入引用条目，格式与 Memoria 插件兼容：
 *
 *   ## YYYY-MM-DD 周X
 *   - HH:MM
 *     ![[文件名（不含扩展名）]]
 *
 * 若对应年份文件不存在，则自动创建。
 * 新条目插入到年份文件中按日期降序的正确位置（最新的在最前面）。
 */

const { Plugin, TFile, TFolder, normalizePath } = require('obsidian');

// ── 默认设置 ──────────────────────────────────────────────
const DEFAULT_SETTINGS = {
  // 日记资料仓（监听目录）
  diaryFolder: '日记/日记资料仓',
  // 日记逻辑仓（年份索引目录）
  indexFolder: '日记/日记逻辑仓',
};

// ── 星期映射 ──────────────────────────────────────────────
const WEEKDAY_MAP = {
  '1': '周一', '2': '周二', '3': '周三', '4': '周四',
  '5': '周五', '6': '周六', '7': '周日',
};

// ── 设置面板 ──────────────────────────────────────────────
class DiaryYearIndexSettingTab extends require('obsidian').PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'Diary Year Index 设置' });

    new require('obsidian').Setting(containerEl)
      .setName('日记资料仓路径')
      .setDesc('日记文件所在的文件夹路径（相对 vault 根目录），插件监听此目录下的新建文件。')
      .addText(text =>
        text
          .setPlaceholder('日记/日记资料仓')
          .setValue(this.plugin.settings.diaryFolder)
          .onChange(async value => {
            this.plugin.settings.diaryFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new require('obsidian').Setting(containerEl)
      .setName('日记逻辑仓路径')
      .setDesc('年份索引文件所在的文件夹路径（相对 vault 根目录），插件在此目录下维护 YYYY.md 文件。')
      .addText(text =>
        text
          .setPlaceholder('日记/日记逻辑仓')
          .setValue(this.plugin.settings.indexFolder)
          .onChange(async value => {
            this.plugin.settings.indexFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );
  }
}

// ── 主插件 ────────────────────────────────────────────────
class DiaryYearIndexPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new DiaryYearIndexSettingTab(this.app, this));

    // 监听文件创建事件
    this.registerEvent(
      this.app.vault.on('create', file => this.handleCreate(file))
    );

    console.log('[DiaryYearIndex] 插件已加载');
  }

  onunload() {
    console.log('[DiaryYearIndex] 插件已卸载');
  }

  // ── 核心逻辑 ──────────────────────────────────────────
  async handleCreate(file) {
    // 只处理 markdown 文件
    if (!(file instanceof TFile) || file.extension !== 'md') return;

    const diaryFolder = normalizePath(this.settings.diaryFolder);
    const fileFolder = normalizePath(file.parent?.path ?? '');

    // 只处理日记资料仓目录下的直接子文件
    if (fileFolder !== diaryFolder) return;

    // 从文件名中提取日期信息
    const info = parseDiaryFilename(file.basename);
    if (!info) {
      console.log(`[DiaryYearIndex] 无法解析日期，跳过：${file.name}`);
      return;
    }

    // 记录当前时分（文件创建时刻）
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    // 稍等，确保文件已完全创建
    await sleep(400);

    // 确保年份索引文件存在，并插入条目
    await this.upsertYearIndex(info, file.basename, hhmm);
  }

  /**
   * 在年份索引文件中插入新日记条目。
   * 若文件不存在则创建；若条目已存在则跳过。
   */
  async upsertYearIndex(info, diaryBasename, hhmm) {
    const { year, date, weekdayCN } = info;
    const indexFolder = normalizePath(this.settings.indexFolder);
    const indexPath = normalizePath(`${indexFolder}/${year}.md`);

    // 构造新条目文本（3 行）
    const newEntry = buildEntry(date, weekdayCN, diaryBasename, hhmm);

    // 检查文件是否存在
    let indexFile = this.app.vault.getAbstractFileByPath(indexPath);

    if (!indexFile) {
      // 文件不存在 → 创建新年份文件
      console.log(`[DiaryYearIndex] 创建年份文件：${indexPath}`);
      const prevYear = String(Number(year) - 1);
      const initialContent = buildInitialYearFile(year, prevYear, newEntry);
      await this.app.vault.create(indexPath, initialContent);
      console.log(`[DiaryYearIndex] 已创建 ${year}.md 并插入条目：${diaryBasename}`);
      return;
    }

    if (!(indexFile instanceof TFile)) {
      console.warn(`[DiaryYearIndex] ${indexPath} 不是文件，跳过`);
      return;
    }

    // 文件已存在 → 读取内容，检查是否已有该条目
    let content = await this.app.vault.read(indexFile);

    const linkText = `![[${diaryBasename}]]`;
    if (content.includes(linkText)) {
      console.log(`[DiaryYearIndex] 条目已存在，跳过：${diaryBasename}`);
      return;
    }

    // 将新条目插入到正确的日期位置（降序：最新的在最前面）
    const updatedContent = insertEntryByDate(content, date, newEntry, year);
    await this.app.vault.modify(indexFile, updatedContent);
    console.log(`[DiaryYearIndex] 已在 ${year}.md 中插入条目：${diaryBasename}`);
  }

  // ── 设置持久化 ────────────────────────────────────────
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

// ── 工具函数 ──────────────────────────────────────────────

/**
 * 解析日记文件名，提取年份、日期、星期中文。
 * 支持格式：【日记】2026-06-18-第25周周4 吵架
 * 返回 { year, date, weekdayCN } 或 null。
 */
function parseDiaryFilename(basename) {
  // 匹配日期 YYYY-MM-DD
  const dateMatch = basename.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) return null;

  const year = dateMatch[1];
  const date = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;

  // 匹配星期数字（周N，N=1~7）
  const weekMatch = basename.match(/周(\d)(?:[^周]|$)/);
  // 文件名末尾的 周N 是星期，格式：第XX周周N
  // 更精确：匹配「第\d+周周N」中的最后一个周N
  const weekMatch2 = basename.match(/第\d+周周(\d)/);
  const weekNum = weekMatch2 ? weekMatch2[1] : (weekMatch ? weekMatch[1] : null);
  const weekdayCN = weekNum ? (WEEKDAY_MAP[weekNum] ?? `周${weekNum}`) : '';

  return { year, date, weekdayCN };
}

/**
 * 构造单条日记条目文本（不含末尾换行）。
 *
 * ## YYYY-MM-DD 周X
 * - HH:MM
 *   ![[文件名]]
 */
function buildEntry(date, weekdayCN, diaryBasename, hhmm) {
  const header = weekdayCN ? `## ${date} ${weekdayCN}` : `## ${date}`;
  return `${header}\n- ${hhmm}\n  ![[${diaryBasename}]]`;
}

/**
 * 构造全新年份文件的初始内容。
 */
function buildInitialYearFile(year, prevYear, entryText) {
  return `---\n上一年: "[[${prevYear}]]"\n---\n\n# ${year}\n\n${entryText}\n`;
}

/**
 * 将新条目按日期降序插入到年份文件内容中。
 *
 * 策略：
 * 1. 找到所有 `## YYYY-MM-DD` 标题的位置和日期。
 * 2. 找到第一个日期 < newDate 的标题，在其前面插入新条目。
 * 3. 若所有现有条目日期都 >= newDate，则追加到文件末尾。
 * 4. 若文件中没有任何日期标题，则追加到 `# YEAR` 标题后面。
 */
function insertEntryByDate(content, newDate, entryText, year) {
  // 找到所有 ## 日期标题的位置
  const headerRegex = /^## (\d{4}-\d{2}-\d{2})[ \t].*/gm;
  const matches = [];
  let m;
  while ((m = headerRegex.exec(content)) !== null) {
    matches.push({ index: m.index, date: m[1] });
  }

  if (matches.length === 0) {
    // 没有任何日期标题，找 # YEAR 标题后面插入
    const yearHeaderRegex = new RegExp(`^# ${year}\\s*$`, 'm');
    const yearMatch = yearHeaderRegex.exec(content);
    if (yearMatch) {
      const insertPos = yearMatch.index + yearMatch[0].length;
      return (
        content.slice(0, insertPos) +
        '\n\n' + entryText + '\n' +
        content.slice(insertPos)
      );
    }
    // 实在找不到，追加到末尾
    return content.trimEnd() + '\n\n' + entryText + '\n';
  }

  // 找第一个日期 < newDate 的标题（降序排列，所以第一个小于的就是插入点）
  for (const match of matches) {
    if (match.date < newDate) {
      // 在这个标题前面插入（保留前面的空行）
      const insertPos = match.index;
      // 确保插入点前有空行
      const before = content.slice(0, insertPos);
      const after = content.slice(insertPos);
      const separator = before.endsWith('\n\n') ? '' : (before.endsWith('\n') ? '\n' : '\n\n');
      return before + separator + entryText + '\n\n' + after;
    }
  }

  // 所有现有条目日期都 >= newDate，追加到文件末尾
  return content.trimEnd() + '\n\n' + entryText + '\n';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = DiaryYearIndexPlugin;
