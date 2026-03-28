const {
  Plugin,
  Notice,
  PluginSettingTab,
  Setting,
  TFolder,
  FuzzySuggestModal,
  normalizePath,
} = require("obsidian");

const DEFAULT_SETTINGS = {
  excludedFolderNames: ".obsidian,.trash",
  preferShareSheet: true,
};

class FolderSuggestModal extends FuzzySuggestModal {
  constructor(app, folders, onChoose) {
    super(app);
    this.folders = folders;
    this.onChoose = onChoose;
    this.setPlaceholder("Choose folder to archive");
  }

  getItems() {
    return this.folders;
  }

  getItemText(folder) {
    return folder.path;
  }

  onChooseItem(folder) {
    this.onChoose(folder);
  }
}

class FolderAsZipPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "archive-folder-as-zip",
      name: "Archive folder as ZIP",
      callback: () => this.openFolderPicker(),
    });

    this.addRibbonIcon("archive", "Archive folder as ZIP", () => {
      this.openFolderPicker();
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;

        menu.addItem((item) => {
          item
            .setTitle("Share folder as ZIP")
            .setIcon("archive")
            .onClick(() => this.archiveFolder(file));
        });
      }),
    );

    this.addSettingTab(new FolderAsZipSettingTab(this.app, this));
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  openFolderPicker() {
    const folders = this.app.vault
      .getAllLoadedFiles()
      .filter((entry) => entry instanceof TFolder)
      .filter((folder) => folder.path !== "/")
      .filter((folder) => !this.shouldExcludePath(folder.path));

    if (!folders.length) {
      new Notice("No folders available for archiving.");
      return;
    }

    new FolderSuggestModal(this.app, folders, (folder) => {
      this.archiveFolder(folder);
    }).open();
  }

  shouldExcludePath(path) {
    const exclusions = this.settings.excludedFolderNames
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (!exclusions.length) return false;

    const normalized = normalizePath(path);
    const segments = normalized.split("/").filter(Boolean);
    return segments.some((segment) => exclusions.includes(segment));
  }

  collectFiles(folder) {
    const output = [];

    const visit = (node) => {
      if (node instanceof TFolder) {
        if (this.shouldExcludePath(node.path)) return;

        for (const child of node.children) {
          visit(child);
        }
        return;
      }

      output.push(node);
    };

    visit(folder);
    return output;
  }

  async archiveFolder(folder) {
    try {
      new Notice(`Preparing archive for: ${folder.path}`);

      const files = this.collectFiles(folder);
      if (!files.length) {
        new Notice("Selected folder has no files to archive.");
        return;
      }

      const zipEntries = [];
      for (const file of files) {
        const relativePath = file.path.slice(folder.path.length).replace(/^\//, "");
        const fileData = await this.app.vault.readBinary(file);
        zipEntries.push({ name: relativePath, data: fileData });
      }

      const archiveBytes = createZip(zipEntries);
      const archiveName = this.buildArchiveName(folder.name);
      const zipBlob = new Blob([archiveBytes], { type: "application/zip" });

      const shared = await this.tryShare(zipBlob, archiveName);
      if (!shared) {
        this.downloadBlob(zipBlob, archiveName);
      }

      new Notice(`Archive ready: ${archiveName}`);
    } catch (error) {
      console.error("folder-as-zip error", error);
      new Notice(`Failed to archive folder: ${error?.message ?? "unknown error"}`);
    }
  }

  buildArchiveName(folderName) {
    const now = new Date();
    const timestamp = now.toISOString().replace(/[:]/g, "-").replace(/\..+$/, "");
    return `${folderName}-${timestamp}.zip`;
  }

  async tryShare(blob, filename) {
    if (!this.settings.preferShareSheet) return false;
    if (typeof navigator === "undefined") return false;
    if (typeof navigator.share !== "function") return false;

    try {
      const file = new File([blob], filename, { type: "application/zip" });
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        return false;
      }

      await navigator.share({ files: [file], title: filename, text: "Folder archive" });
      return true;
    } catch (error) {
      if (String(error?.name) === "AbortError") {
        new Notice("Share canceled. Saving locally instead.");
      }
      return false;
    }
  }

  downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 5000);
  }
}

class FolderAsZipSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Excluded folder names")
      .setDesc("Comma-separated folder names to skip recursively, e.g. .obsidian,.trash")
      .addTextArea((component) => {
        component
          .setValue(this.plugin.settings.excludedFolderNames)
          .onChange(async (value) => {
            this.plugin.settings.excludedFolderNames = value;
            await this.plugin.saveSettings();
          });
        component.inputEl.rows = 2;
      });

    new Setting(containerEl)
      .setName("Prefer mobile share sheet")
      .setDesc("Try iOS/Android share sheet first. If unavailable, download ZIP.")
      .addToggle((component) =>
        component.setValue(this.plugin.settings.preferShareSheet).onChange(async (value) => {
          this.plugin.settings.preferShareSheet = value;
          await this.plugin.saveSettings();
        }),
      );
  }
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const fileNameBytes = encodeUtf8(entry.name);
    const dataBytes = ensureUint8(entry.data);
    const crc = crc32(dataBytes);

    const localHeader = buildLocalFileHeader(fileNameBytes, crc, dataBytes.length);
    localParts.push(localHeader, fileNameBytes, dataBytes);

    const centralHeader = buildCentralDirectoryHeader(fileNameBytes, crc, dataBytes.length, offset);
    centralParts.push(centralHeader, fileNameBytes);

    offset += localHeader.length + fileNameBytes.length + dataBytes.length;
  }

  const centralDirectorySize = byteLength(centralParts);
  const centralDirectoryOffset = offset;
  const endRecord = buildEndOfCentralDirectory(entries.length, centralDirectorySize, centralDirectoryOffset);

  return concatBytes([...localParts, ...centralParts, endRecord]);
}

function buildLocalFileHeader(fileNameBytes, crc, size) {
  const out = new Uint8Array(30);
  const view = new DataView(out.buffer);

  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint32(14, crc >>> 0, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, fileNameBytes.length, true);
  view.setUint16(28, 0, true);

  return out;
}

function buildCentralDirectoryHeader(fileNameBytes, crc, size, localHeaderOffset) {
  const out = new Uint8Array(46);
  const view = new DataView(out.buffer);

  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint16(14, 0, true);
  view.setUint32(16, crc >>> 0, true);
  view.setUint32(20, size, true);
  view.setUint32(24, size, true);
  view.setUint16(28, fileNameBytes.length, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, localHeaderOffset, true);

  return out;
}

function buildEndOfCentralDirectory(fileCount, centralDirectorySize, centralDirectoryOffset) {
  const out = new Uint8Array(22);
  const view = new DataView(out.buffer);

  view.setUint32(0, 0x06054b50, true);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, fileCount, true);
  view.setUint16(10, fileCount, true);
  view.setUint32(12, centralDirectorySize, true);
  view.setUint32(16, centralDirectoryOffset, true);
  view.setUint16(20, 0, true);

  return out;
}

function concatBytes(parts) {
  const length = byteLength(parts);
  const out = new Uint8Array(length);
  let cursor = 0;

  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }

  return out;
}

function byteLength(parts) {
  return parts.reduce((sum, part) => sum + part.length, 0);
}

function ensureUint8(value) {
  if (value instanceof Uint8Array) return value;
  return new Uint8Array(value);
}

function encodeUtf8(value) {
  return new TextEncoder().encode(value);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

module.exports = FolderAsZipPlugin;
