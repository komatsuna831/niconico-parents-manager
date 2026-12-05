/**
 * ニコニコ親作品管理アプリ
 * 単方向データフロー: Events -> State更新 -> Storage保存 -> Render再描画
 * 論理モジュール構成: CONSTANTS / State / Storage / Logic / Render / Events
 */
(() => {
  'use strict';

  /* ==========================================================================
     1. CONSTANTS（定数・初期スキーマ定義）
     ========================================================================== */
  const CONSTANTS = {
    STORAGE_KEY: 'niconico_material_manager_v1',
    SCHEMA_VERSION: 1,
    STORAGE_LIMIT_BYTES: 5 * 1024 * 1024, // 5MB（UTF-16換算）
    STORAGE_WARN_RATIO: 0.70,             // 70%以上で黄
    STORAGE_DANGER_RATIO: 0.90,           // 90%以上で赤
    UNCATEGORIZED_FILTER_VALUE: '__uncategorized__',

    // ニコニコIDプレフィックスのホワイトリスト（定数更新のみで拡張可能）
    NICONICO_ID_PREFIXES: ['sm', 'nm', 'so', 'nc', 'im', 'mg', 'lv', 'td', 'gm', 'ss'],

    DEFAULT_CATEGORIES: [
      '立ち絵',
      '画像',
      'BGM',
      '効果音',
      'ツール',
      '告知動画',
      '参考動画'
    ],

    DEFAULT_CATEGORY_COLORS: {
      '立ち絵': '#e3f2fd',
      '画像': '#e8f5e9',
      'BGM': '#fff3e0',
      '効果音': '#fce4ec',
      'ツール': '#f3e5f5',
      '告知動画': '#e0f7fa',
      '参考動画': '#fffde7'
    },

    // ニコニコモンズに倣った利用範囲ラベル（内部キーは設計書互換を維持）
    USAGE_SCOPE_LABELS: {
      '': '未設定',
      unlimited: 'どこでも',
      internet: 'インターネット全般',
      niconico: 'ニコニコ関連のみ'
    },

    COMMERCIAL_USE_LABELS: {
      '': '未設定',
      allowed: '可',
      disallowed: '不可'
    },

    STATUS_LABELS: {
      active: '公開中',
      unavailable: '公開終了'
    },

    VIEW_TITLES: {
      materials: '素材一覧',
      presets: 'プリセット一覧',
      histories: '出力履歴',
      settings: '設定'
    }
  };

  /* ==========================================================================
     2. State（アプリケーション状態：永続データ本体 ＋ UI一時状態）
     ========================================================================== */
  const State = {
    data: null,

    ui: {
      currentView: 'materials',
      rightPaneOpen: true,
      sortOrder: 'desc',              // 'desc': 新しい順 / 'asc': 古い順
      hideUnavailable: false,
      filterCategory: '',             // '': すべて / '__uncategorized__': 未分類 / カテゴリ名
      filterTag: '',
      filterKeyword: '',
      editingMaterialId: null,        // インライン編集中の素材ID（同時1行のみ）
      editingContext: null,           // 'materials' | 'preset'
      selectedIds: new Set(),         // 素材一覧での一括操作用ID集合
      selectedPresetId: null,         // プリセット詳細で開いているプリセットID
      presetSelectedIds: new Set(),   // プリセット詳細での手動選択用ID集合
      expandedHistoryIds: new Set(),  // 出力履歴で詳細展開中の履歴ID集合
      toastTimerId: null
    }
  };

  /* ==========================================================================
     3. Storage（localStorage 読み書き・初期化・容量計算・例外ハンドリング）
     ========================================================================== */
  const Storage = {
    createInitialData() {
      return {
        schemaVersion: CONSTANTS.SCHEMA_VERSION,
        settings: {
          historyLimit: 20,
          enterToSave: true,
          defaultRegisterCollapsed: false,
          hideUnavailableByDefault: false,
          theme: 'light',
          unavailableCopyPolicy: 'warn',
          categoryColors: { ...CONSTANTS.DEFAULT_CATEGORY_COLORS }
        },
        categories: [...CONSTANTS.DEFAULT_CATEGORIES],
        materials: [],
        activeMaterialIds: [],
        presets: [],
        histories: []
      };
    },

    load() {
      try {
        const raw = localStorage.getItem(CONSTANTS.STORAGE_KEY);
        if (!raw) {
          const initial = this.createInitialData();
          this.save(initial);
          return initial;
        }
        const parsed = JSON.parse(raw);
        return this.migrateAndNormalize(parsed);
      } catch (err) {
        console.error('ストレージ読み込みエラー:', err);
        Render.showToast(
          '保存データの読み込みに失敗しました。初期化状態で起動します。',
          'error'
        );
        return this.createInitialData();
      }
    },

    migrateAndNormalize(parsed) {
      const base = this.createInitialData();
      if (!parsed || typeof parsed !== 'object') return base;

      return {
        schemaVersion: CONSTANTS.SCHEMA_VERSION,
        settings: {
          ...base.settings,
          ...(parsed.settings || {}),
          categoryColors: {
            ...base.settings.categoryColors,
            ...((parsed.settings && parsed.settings.categoryColors) || {})
          }
        },
        categories: Array.isArray(parsed.categories) ? parsed.categories : base.categories,
        materials: Array.isArray(parsed.materials) ? parsed.materials : [],
        activeMaterialIds: Array.isArray(parsed.activeMaterialIds) ? parsed.activeMaterialIds : [],
        presets: Array.isArray(parsed.presets) ? parsed.presets : [],
        histories: Array.isArray(parsed.histories) ? parsed.histories : []
      };
    },

    save(data) {
      try {
        const serialized = JSON.stringify(data);
        localStorage.setItem(CONSTANTS.STORAGE_KEY, serialized);
        return true;
      } catch (err) {
        console.error('ストレージ保存エラー:', err);
        const msg = err && err.name === 'QuotaExceededError'
          ? 'ストレージ容量の上限に達しました。設定画面からJSONエクスポートで退避してください。'
          : 'データの保存に失敗しました。';
        Render.showToast(msg, 'error');
        return false;
      }
    },

    getUsageInfo() {
      try {
        const raw = localStorage.getItem(CONSTANTS.STORAGE_KEY) || '';
        const bytes = raw.length * 2;
        const ratio = Math.min(bytes / CONSTANTS.STORAGE_LIMIT_BYTES, 1);
        return {
          bytes,
          mb: bytes / (1024 * 1024),
          limitMb: CONSTANTS.STORAGE_LIMIT_BYTES / (1024 * 1024),
          percent: Math.round(ratio * 100),
          ratio
        };
      } catch (_err) {
        return { bytes: 0, mb: 0, limitMb: 5.0, percent: 0, ratio: 0 };
      }
    }
  };

  /* ==========================================================================
     4. Logic（純粋関数中心の業務ロジック）
     ========================================================================== */
  const Logic = {
    /**
     * ID文字列から半角・全角スペース等の空白文字を除去
     */
    stripWhitespace(str) {
      return String(str ?? '').replace(/[\s\u3000]+/g, '');
    },

    extractMaterialId(rawInput, source = 'niconico') {
      const trimmed = (rawInput || '').trim();
      if (!trimmed) return '';
      if (source === 'niconico') {
        return this.stripWhitespace(this.extractNiconicoId(trimmed));
      }
      return this.stripWhitespace(trimmed);
    },

    extractNiconicoId(text) {
      const prefixPattern = CONSTANTS.NICONICO_ID_PREFIXES.join('|');
      const idRegex = new RegExp(`^(${prefixPattern})\\d+`, 'i');

      if (/^https?:\/\//i.test(text)) {
        const withoutQuery = text.split(/[?#]/)[0].replace(/\/+$/, '');
        const lastSegment = withoutQuery.split('/').pop() || '';
        const match = lastSegment.match(idRegex);
        return match ? match[0].toLowerCase() : lastSegment;
      }

      const match = text.match(idRegex);
      return match ? match[0].toLowerCase() : text;
    },

    isDuplicateId(id) {
      const normalized = this.stripWhitespace(id).toLowerCase();
      return State.data.materials.some((m) => m.id.toLowerCase() === normalized);
    },

    parseTags(tagString) {
      if (!tagString) return [];
      const seen = new Set();
      return tagString
        .split(/[,、]/)
        .map((t) => t.trim())
        .filter((t) => {
          if (!t || seen.has(t)) return false;
          seen.add(t);
          return true;
        });
    },

    parseTagFilterQuery(rawQuery) {
      const trimmed = (rawQuery || '').trim();
      if (!trimmed) return [];

      const tokens = [];
      const regex = /"([^"]+)"|([^\s\u3000]+)/g;
      let match;
      while ((match = regex.exec(trimmed)) !== null) {
        if (match[1] !== undefined) {
          const val = match[1].trim().toLowerCase();
          if (val) tokens.push({ value: val, exact: true });
        } else if (match[2] !== undefined) {
          const val = match[2].trim().toLowerCase();
          if (val) tokens.push({ value: val, exact: false });
        }
      }
      return tokens;
    },

    evaluateTagFilter(material, tagTokens) {
      if (!tagTokens || tagTokens.length === 0) return true;
      const tags = (material.tags || []).map((t) => t.toLowerCase());
      if (tags.length === 0) return false;

      return tagTokens.every((token) => {
        if (token.exact) {
          return tags.some((t) => t === token.value);
        }
        return tags.some((t) => t.includes(token.value));
      });
    },

    parseKeywordQuery(rawQuery) {
      const trimmed = (rawQuery || '').trim();
      if (!trimmed) return { orGroups: [] };

      const normalized = trimmed.replace(/\|/g, ' | ');
      const rawTokens = normalized.split(/[\s\u3000]+/).filter(Boolean);

      const orGroups = [];
      let currentGroup = { includes: [], excludes: [] };

      for (const token of rawTokens) {
        if (token === 'OR' || token === '|') {
          if (currentGroup.includes.length > 0 || currentGroup.excludes.length > 0) {
            orGroups.push(currentGroup);
            currentGroup = { includes: [], excludes: [] };
          }
          continue;
        }

        if (token.startsWith('-') && token.length > 1) {
          currentGroup.excludes.push(token.slice(1).toLowerCase());
        } else if (token !== '-') {
          currentGroup.includes.push(token.toLowerCase());
        }
      }

      if (currentGroup.includes.length > 0 || currentGroup.excludes.length > 0) {
        orGroups.push(currentGroup);
      }

      return { orGroups };
    },

    evaluateKeywordQuery(material, conditionObj) {
      if (!conditionObj || !conditionObj.orGroups || conditionObj.orGroups.length === 0) {
        return true;
      }

      const targetText = [
        material.id || '',
        material.title || '',
        material.author || ''
      ].join(' ').toLowerCase();

      return conditionObj.orGroups.some((group) => {
        const includesOk = group.includes.every((word) => targetText.includes(word));
        if (!includesOk) return false;
        const excludesOk = group.excludes.every((word) => !targetText.includes(word));
        return excludesOk;
      });
    },

    getVisibleMaterials() {
      const tagTokens = this.parseTagFilterQuery(State.ui.filterTag);
      const keywordCond = this.parseKeywordQuery(State.ui.filterKeyword);
      const filterCategory = State.ui.filterCategory;

      const list = State.data.materials.filter((m) => {
        if (State.ui.hideUnavailable && m.status === 'unavailable') {
          return false;
        }

        if (filterCategory === CONSTANTS.UNCATEGORIZED_FILTER_VALUE) {
          if (m.category) return false;
        } else if (filterCategory) {
          if (m.category !== filterCategory) return false;
        }

        if (!this.evaluateTagFilter(m, tagTokens)) {
          return false;
        }

        if (!this.evaluateKeywordQuery(m, keywordCond)) {
          return false;
        }

        return true;
      });

      list.sort((a, b) => {
        const timeA = new Date(a.createdAt).getTime() || 0;
        const timeB = new Date(b.createdAt).getTime() || 0;
        return State.ui.sortOrder === 'desc' ? timeB - timeA : timeA - timeB;
      });

      return list;
    },

    countMaterialsByCategory(categoryName) {
      return State.data.materials.filter((m) => m.category === categoryName).length;
    },

    findMaterialById(id) {
      return State.data.materials.find((m) => m.id === id) || null;
    },

    findPresetById(id) {
      return State.data.presets.find((p) => p.id === id) || null;
    },

    /**
     * カテゴリバッジ・行背景用のHEXカラーを取得
     */
    getCategoryColor(categoryName) {
      if (!categoryName) return '#e5e7eb';
      const colorMap = State.data.settings.categoryColors || {};
      if (colorMap[categoryName]) return colorMap[categoryName];

      let hash = 0;
      for (let i = 0; i < categoryName.length; i++) {
        hash = categoryName.charCodeAt(i) + ((hash << 5) - hash);
      }
      const hue = Math.abs(hash) % 360;
      return this.hslToHex(hue, 65, 90);
    },

    /**
     * HEXカラー（#rrggbb / #rgb）を CSS rgba() 用の "r, g, b" 文字列へ変換
     */
    hexToRgbTuple(hex) {
      const clean = String(hex || '').replace('#', '').trim();
      if (/^[0-9a-f]{3}$/i.test(clean)) {
        const r = parseInt(clean[0] + clean[0], 16);
        const g = parseInt(clean[1] + clean[1], 16);
        const b = parseInt(clean[2] + clean[2], 16);
        return `${r}, ${g}, ${b}`;
      }
      if (/^[0-9a-f]{6}$/i.test(clean)) {
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        return `${r}, ${g}, ${b}`;
      }
      return null;
    },

    hslToHex(h, s, l) {
      const sNorm = s / 100;
      const lNorm = l / 100;
      const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
      const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
      const m = lNorm - c / 2;
      let r = 0, g = 0, b = 0;
      if (h < 60) { r = c; g = x; b = 0; }
      else if (h < 120) { r = x; g = c; b = 0; }
      else if (h < 180) { r = 0; g = c; b = x; }
      else if (h < 240) { r = 0; g = x; b = c; }
      else if (h < 300) { r = x; g = 0; b = c; }
      else { r = c; g = 0; b = x; }
      const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
      return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    },

    removeMaterialWithIntegrity(materialId) {
      State.data.materials = State.data.materials.filter((m) => m.id !== materialId);
      State.data.activeMaterialIds = State.data.activeMaterialIds.filter((id) => id !== materialId);
      State.data.presets = State.data.presets.map((preset) => ({
        ...preset,
        materialIds: (preset.materialIds || []).filter((id) => id !== materialId)
      }));
      State.ui.selectedIds.delete(materialId);
      State.ui.presetSelectedIds.delete(materialId);
      if (State.ui.editingMaterialId === materialId) {
        State.ui.editingMaterialId = null;
        State.ui.editingContext = null;
      }
    },

    bulkRemoveMaterials(ids) {
      const idSet = new Set(ids);
      State.data.materials = State.data.materials.filter((m) => !idSet.has(m.id));
      State.data.activeMaterialIds = State.data.activeMaterialIds.filter((id) => !idSet.has(id));
      State.data.presets = State.data.presets.map((preset) => ({
        ...preset,
        materialIds: (preset.materialIds || []).filter((id) => !idSet.has(id))
      }));
      for (const id of idSet) {
        State.ui.selectedIds.delete(id);
        State.ui.presetSelectedIds.delete(id);
      }
      if (State.ui.editingMaterialId && idSet.has(State.ui.editingMaterialId)) {
        State.ui.editingMaterialId = null;
        State.ui.editingContext = null;
      }
    },

    bulkAddTags(ids, newTags) {
      const idSet = new Set(ids);
      let updatedCount = 0;
      State.data.materials.forEach((m) => {
        if (!idSet.has(m.id)) return;
        const current = Array.isArray(m.tags) ? m.tags : [];
        const mergedSet = new Set(current);
        let changed = false;
        newTags.forEach((tag) => {
          if (!mergedSet.has(tag)) {
            mergedSet.add(tag);
            changed = true;
          }
        });
        if (changed) {
          m.tags = Array.from(mergedSet);
          updatedCount++;
        }
      });
      return updatedCount;
    },

    bulkChangeCategory(ids, categoryName) {
      const idSet = new Set(ids);
      let count = 0;
      State.data.materials.forEach((m) => {
        if (!idSet.has(m.id)) return;
        m.category = categoryName;
        count++;
      });
      return count;
    },

    bulkClearMemo(ids) {
      const idSet = new Set(ids);
      let count = 0;
      State.data.materials.forEach((m) => {
        if (!idSet.has(m.id)) return;
        if (m.memo) {
          m.memo = '';
          count++;
        }
      });
      return count;
    },

    bulkAddToActiveList(ids) {
      const existing = new Set(State.data.activeMaterialIds);
      let addedCount = 0;
      let unavailableCount = 0;
      let missingCount = 0;

      for (const id of ids) {
        const m = this.findMaterialById(id);
        if (!m) {
          missingCount++;
          continue;
        }
        if (existing.has(id)) continue;
        State.data.activeMaterialIds.push(id);
        existing.add(id);
        addedCount++;
        if (m.status === 'unavailable') {
          unavailableCount++;
        }
      }
      return { addedCount, unavailableCount, missingCount };
    },

    getOutputTargetIds() {
      const excludeUnavailable = State.data.settings.unavailableCopyPolicy === 'exclude';
      const uniqueIds = [];
      const seen = new Set();
      for (const id of State.data.activeMaterialIds) {
        if (seen.has(id)) continue;
        const m = this.findMaterialById(id);
        if (excludeUnavailable && m && m.status === 'unavailable') {
          continue;
        }
        seen.add(id);
        uniqueIds.push(id);
      }
      return uniqueIds;
    },

    buildOutputIdString() {
      return this.getOutputTargetIds().join(' ');
    },

    recordHistory(copiedIds) {
      if (!Array.isArray(copiedIds) || copiedIds.length === 0) return;

      const now = new Date().toISOString();
      const histories = State.data.histories;
      const latest = histories[0];

      const isSameAsLatest =
        latest &&
        Array.isArray(latest.materialIds) &&
        latest.materialIds.length === copiedIds.length &&
        latest.materialIds.every((id, idx) => id === copiedIds[idx]);

      if (isSameAsLatest) {
        latest.copiedAt = now;
      } else {
        histories.unshift({
          id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          materialIds: [...copiedIds],
          copiedAt: now
        });
      }

      const limit = Math.max(1, Math.min(100, Number(State.data.settings.historyLimit) || 20));
      if (histories.length > limit) {
        State.data.histories = histories.slice(0, limit);
      }
    },

    getInlineEditKeyAction(event, settings) {
      if (event.key === 'Escape') return 'cancel';
      if (event.key === 'Enter') {
        const enterToSave = settings ? settings.enterToSave !== false : true;
        if (enterToSave) {
          if (!event.shiftKey && !event.isComposing) return 'save';
        } else {
          if (event.ctrlKey && !event.isComposing) return 'save';
        }
      }
      return null;
    },

    async copyTextWithFallback(text, textareaEl) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
          return 'clipboard';
        } catch (_err) {
          // フォールバックへ
        }
      }

      try {
        textareaEl.focus();
        textareaEl.select();
        const ok = document.execCommand('copy');
        if (ok) return 'execCommand';
      } catch (_err) {
        // 最終フォールバックへ
      }

      textareaEl.focus();
      textareaEl.select();
      return 'manual';
    },

    buildMaterialsCsv() {
      const escapeCsv = (val) => {
        const s = String(val ?? '');
        if (/[",\r\n]/.test(s)) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };

      const headers = [
        'ID',
        'タイトル',
        '作者',
        'カテゴリ',
        'タグ',
        '利用範囲',
        '収益化(個人)',
        'ステータス',
        'メモ',
        '登録日時'
      ];

      const rows = State.data.materials.map((m) => [
        m.id,
        m.title,
        m.author || '',
        m.category || '未分類',
        (m.tags || []).join('|'),
        CONSTANTS.USAGE_SCOPE_LABELS[m.usageScope || ''] || '未設定',
        CONSTANTS.COMMERCIAL_USE_LABELS[m.commercialUse || ''] || '未設定',
        CONSTANTS.STATUS_LABELS[m.status || 'active'] || '公開中',
        m.memo || '',
        m.createdAt || ''
      ]);

      const csvLines = [headers, ...rows].map((row) => row.map(escapeCsv).join(','));
      return '\uFEFF' + csvLines.join('\r\n');
    },

    validateImportData(parsed) {
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'JSONのルート構造が不正です。' };
      }
      if (!Array.isArray(parsed.materials)) {
        return { ok: false, error: 'materials 配列が見つかりません。' };
      }
      for (let i = 0; i < parsed.materials.length; i++) {
        const m = parsed.materials[i];
        if (!m || typeof m !== 'object' || !m.id || !m.title) {
          return {
            ok: false,
            error: `materials[${i}] に必須項目（id または title）が不足しています。`
          };
        }
      }
      return { ok: true };
    },

    /**
     * JSONインポートのマージ処理
     * - materials: 同一ID上書き＆非重複保持
     * - categories: 和集合
     * - settings.categoryColors: 同一カテゴリ上書き＆非重複保持
     * - presets: ID一致優先、同名一致も上書き、非重複保持
     * - activeMaterialIds / histories: オプション指定時のみ復元
     */
    mergeImportedData(parsed, options) {
      // 1. materials マージ
      const matMap = new Map(State.data.materials.map((m) => [m.id.toLowerCase(), m]));
      let overwrittenMat = 0;
      let addedMat = 0;

      parsed.materials.forEach((rawM) => {
        const normalizedId = this.stripWhitespace(rawM.id).toLowerCase();
        if (!normalizedId) return;
        const normalizedMat = {
          id: normalizedId,
          source: rawM.source || 'niconico',
          url: rawM.url || '',
          title: String(rawM.title).trim(),
          author: rawM.author ? String(rawM.author).trim() : '',
          category: rawM.category ? String(rawM.category).trim() : '',
          tags: Array.isArray(rawM.tags) ? rawM.tags.map((t) => String(t).trim()).filter(Boolean) : [],
          usageScope: rawM.usageScope || '',
          commercialUse: rawM.commercialUse || '',
          memo: rawM.memo ? String(rawM.memo).trim() : '',
          status: rawM.status === 'unavailable' ? 'unavailable' : 'active',
          createdAt: rawM.createdAt || new Date().toISOString()
        };

        if (matMap.has(normalizedId)) {
          overwrittenMat++;
        } else {
          addedMat++;
        }
        matMap.set(normalizedId, normalizedMat);
      });
      State.data.materials = Array.from(matMap.values());

      // 2. categories 和集合
      const catSet = new Set(State.data.categories);
      if (Array.isArray(parsed.categories)) {
        parsed.categories.forEach((c) => {
          const name = String(c || '').trim();
          if (name) catSet.add(name);
        });
      }
      State.data.materials.forEach((m) => {
        if (m.category) catSet.add(m.category);
      });
      State.data.categories = Array.from(catSet);

      // 3. カテゴリ配色（settings.categoryColors）のマージ
      const importedColors =
        parsed.settings &&
        parsed.settings.categoryColors &&
        typeof parsed.settings.categoryColors === 'object'
          ? parsed.settings.categoryColors
          : null;
      if (importedColors) {
        if (!State.data.settings.categoryColors) {
          State.data.settings.categoryColors = {};
        }
        Object.entries(importedColors).forEach(([catName, colorVal]) => {
          const name = String(catName || '').trim();
          const hex = String(colorVal || '').trim();
          if (name && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) {
            State.data.settings.categoryColors[name] = hex;
          }
        });
      }

      // 4. presets マージ（ID一致優先、同名一致も上書き）
      if (Array.isArray(parsed.presets)) {
        parsed.presets.forEach((rawP) => {
          if (!rawP || !rawP.name) return;
          const presetObj = {
            id: rawP.id || `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: String(rawP.name).trim(),
            materialIds: Array.isArray(rawP.materialIds)
              ? Array.from(new Set(rawP.materialIds.map((id) => this.stripWhitespace(id).toLowerCase()).filter(Boolean)))
              : [],
            createdAt: rawP.createdAt || new Date().toISOString()
          };

          const byIdIdx = State.data.presets.findIndex((p) => p.id === presetObj.id);
          if (byIdIdx !== -1) {
            State.data.presets[byIdIdx] = presetObj;
            return;
          }
          const byNameIdx = State.data.presets.findIndex((p) => p.name === presetObj.name);
          if (byNameIdx !== -1) {
            State.data.presets[byNameIdx] = presetObj;
            return;
          }
          State.data.presets.push(presetObj);
        });
      }

      // 5. activeMaterialIds（任意復元）
      if (options.restoreActive && Array.isArray(parsed.activeMaterialIds)) {
        const validIds = parsed.activeMaterialIds
          .map((id) => this.stripWhitespace(id).toLowerCase())
          .filter((id) => matMap.has(id));
        State.data.activeMaterialIds = Array.from(new Set(validIds));
      }

      // 6. histories（任意復元）
      if (options.restoreHistories && Array.isArray(parsed.histories)) {
        const limit = Math.max(1, Math.min(100, Number(State.data.settings.historyLimit) || 20));
        State.data.histories = parsed.histories
          .filter((h) => h && Array.isArray(h.materialIds))
          .slice(0, limit);
      }

      return { addedMat, overwrittenMat };
    },

    formatDateTime(isoStr) {
      if (!isoStr) return '-';
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return isoStr;
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },

    formatDateStamp() {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    },

    downloadFile(content, filename, mimeType) {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },

    escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  };

  /* ==========================================================================
     5. Render（State を入力として画面全体を再描画）
     ========================================================================== */
  const Render = {
    all() {
      this.theme();
      this.layout();
      this.navigation();
      this.categorySelectOptions();
      this.presetSelectOptions();
      this.toolbar();
      this.bulkActionBar();
      this.materialTable();
      this.presetsView();
      this.historiesView();
      this.settingsControls();
      this.categoryManagement();
      this.activeList();
      this.storageGauge();
    },

    theme() {
      const theme = State.data.settings.theme === 'dark' ? 'dark' : 'light';
      document.body.dataset.theme = theme;
    },

    layout() {
      const layoutEl = document.getElementById('app-layout');
      const toggleBtn = document.getElementById('btn-toggle-right-pane');
      const count = State.data.activeMaterialIds.length;

      if (State.ui.rightPaneOpen) {
        layoutEl.classList.remove('right-collapsed');
        toggleBtn.classList.remove('is-collapsed');
        toggleBtn.setAttribute('aria-expanded', 'true');
        toggleBtn.textContent = '閉じる';
      } else {
        layoutEl.classList.add('right-collapsed');
        toggleBtn.classList.add('is-collapsed');
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.textContent = `使用素材リストを開く（${count}件）`;
      }
    },

    navigation() {
      const current = State.ui.currentView;
      document.getElementById('center-header-title').textContent =
        CONSTANTS.VIEW_TITLES[current] || '素材一覧';

      document.querySelectorAll('.nav-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.view === current);
      });

      document.querySelectorAll('.center-view').forEach((viewEl) => {
        viewEl.classList.toggle('is-active', viewEl.id === `view-${current}`);
      });
    },

    categorySelectOptions() {
      const categories = State.data.categories;
      const catOptionsHtml = categories.map(
        (cat) => `<option value="${Logic.escapeHtml(cat)}">${Logic.escapeHtml(cat)}</option>`
      ).join('');

      const regSelect = document.getElementById('reg-category');
      const regVal = regSelect.value;
      regSelect.innerHTML = `<option value="">未分類</option>${catOptionsHtml}`;
      if (regVal && categories.includes(regVal)) {
        regSelect.value = regVal;
      }

      const filterSelect = document.getElementById('filter-category');
      filterSelect.innerHTML =
        `<option value="">すべてのカテゴリ</option>` +
        `<option value="${CONSTANTS.UNCATEGORIZED_FILTER_VALUE}">未分類</option>` +
        catOptionsHtml;
      if (
        State.ui.filterCategory === CONSTANTS.UNCATEGORIZED_FILTER_VALUE ||
        categories.includes(State.ui.filterCategory)
      ) {
        filterSelect.value = State.ui.filterCategory;
      } else {
        State.ui.filterCategory = '';
        filterSelect.value = '';
      }

      const bulkSelect = document.getElementById('bulk-category-select');
      const bulkVal = bulkSelect.value;
      bulkSelect.innerHTML = `<option value="">未分類</option>${catOptionsHtml}`;
      if (bulkVal && categories.includes(bulkVal)) {
        bulkSelect.value = bulkVal;
      }
    },

    presetSelectOptions() {
      const select = document.getElementById('bulk-preset-select');
      const currentVal = select.value;
      const presets = State.data.presets;

      if (presets.length === 0) {
        select.innerHTML = '<option value="">（プリセットなし）</option>';
        select.disabled = true;
        document.getElementById('btn-bulk-add-preset').disabled = true;
        return;
      }

      select.disabled = false;
      document.getElementById('btn-bulk-add-preset').disabled = false;
      select.innerHTML = presets.map(
        (p) => `<option value="${Logic.escapeHtml(p.id)}">${Logic.escapeHtml(p.name)}（${(p.materialIds || []).length}件）</option>`
      ).join('');

      if (currentVal && presets.some((p) => p.id === currentVal)) {
        select.value = currentVal;
      }
    },

    /**
     * 検索入力欄を State.ui と明示的に同期（初期化・リセット時など）
     */
    syncFilterInputs() {
      document.getElementById('filter-category').value = State.ui.filterCategory;
      document.getElementById('filter-tag').value = State.ui.filterTag;
      document.getElementById('filter-keyword').value = State.ui.filterKeyword;
    },

    toolbar() {
      document.getElementById('sort-order').value = State.ui.sortOrder;
      document.getElementById('toggle-hide-unavailable').checked = State.ui.hideUnavailable;
      const visibleCount = Logic.getVisibleMaterials().length;
      const totalCount = State.data.materials.length;
      document.getElementById('material-count-label').textContent =
        visibleCount === totalCount
          ? `全 ${totalCount} 件`
          : `表示 ${visibleCount} 件 / 全 ${totalCount} 件`;
    },

    bulkActionBar() {
      const bar = document.getElementById('bulk-action-bar');
      const countEl = document.getElementById('bulk-selected-count');
      const selectedCount = State.ui.selectedIds.size;

      if (selectedCount > 0) {
        bar.hidden = false;
        countEl.textContent = `${selectedCount}件選択中`;
      } else {
        bar.hidden = true;
      }
    },

    materialTable() {
      const tbody = document.getElementById('material-table-body');
      const selectAllCheckbox = document.getElementById('check-select-all');
      const materials = Logic.getVisibleMaterials();

      if (materials.length === 0) {
        selectAllCheckbox.checked = false;
        selectAllCheckbox.indeterminate = false;
        selectAllCheckbox.disabled = true;
      } else {
        selectAllCheckbox.disabled = false;
        const selectedVisibleCount = materials.filter((m) => State.ui.selectedIds.has(m.id)).length;
        selectAllCheckbox.checked = selectedVisibleCount === materials.length;
        selectAllCheckbox.indeterminate =
          selectedVisibleCount > 0 && selectedVisibleCount < materials.length;
      }

      if (materials.length === 0) {
        const hasFilter =
          Boolean(State.ui.filterCategory) ||
          Boolean(State.ui.filterTag.trim()) ||
          Boolean(State.ui.filterKeyword.trim()) ||
          State.ui.hideUnavailable;
        const emptyMessage = State.data.materials.length === 0
          ? '登録されている素材はありません。上の「新規素材登録」から追加してください。'
          : hasFilter
            ? '検索・絞り込み条件に一致する素材はありません。'
            : '表示できる素材はありません。';

        tbody.innerHTML = `
          <tr>
            <td colspan="12" class="empty-row">${emptyMessage}</td>
          </tr>
        `;
        return;
      }

      const rowsHtml = materials.map((m) => {
        const isEditing =
          State.ui.editingContext === 'materials' && State.ui.editingMaterialId === m.id;
        return isEditing ? this.buildEditingRowHtml(m) : this.buildNormalRowHtml(m);
      });

      tbody.innerHTML = rowsHtml.join('');
    },

    /**
     * 行背景へ透過カテゴリ色を適用するための class / style 属性を生成
     */
    buildRowCategoryBgAttrs(categoryName) {
      if (!categoryName) return { cls: '', style: '' };
      const hex = Logic.getCategoryColor(categoryName);
      const rgb = Logic.hexToRgbTuple(hex);
      if (!rgb) return { cls: '', style: '' };
      return {
        cls: 'has-category-bg',
        style: `style="--row-cat-rgb: ${rgb};"`
      };
    },

    buildNormalRowHtml(m) {
      const isUnavailable = m.status === 'unavailable';
      const isSelected = State.ui.selectedIds.has(m.id);
      const bgAttrs = this.buildRowCategoryBgAttrs(m.category);
      const rowClasses = [];
      if (bgAttrs.cls) rowClasses.push(bgAttrs.cls);
      if (isUnavailable) rowClasses.push('row-unavailable');
      if (isSelected) rowClasses.push('row-selected');

      const catColor = Logic.getCategoryColor(m.category);
      const categoryHtml = m.category
        ? `<span class="badge-category" style="background:${catColor};">${Logic.escapeHtml(m.category)}</span>`
        : '<span class="helper-text">未分類</span>';

      const tagsHtml = (m.tags || []).length > 0
        ? m.tags.map((t) => `<span class="tag-chip">${Logic.escapeHtml(t)}</span>`).join('')
        : '<span class="helper-text">-</span>';

      const scopeLabel = CONSTANTS.USAGE_SCOPE_LABELS[m.usageScope || ''] || '未設定';
      const commercialLabel = CONSTANTS.COMMERCIAL_USE_LABELS[m.commercialUse || ''] || '未設定';
      const statusBtnLabel = isUnavailable ? '公開復帰' : '公開終了';
      const addBtnTitle = isUnavailable
        ? '公開終了素材です（追加時に警告を表示）'
        : '使用素材リストへ追加';

      return `
        <tr data-id="${Logic.escapeHtml(m.id)}" class="${rowClasses.join(' ')}" ${bgAttrs.style}>
          <td class="col-check">
            <input type="checkbox" data-action="select-row" ${isSelected ? 'checked' : ''} aria-label="${Logic.escapeHtml(m.id)}を選択">
          </td>
          <td><span class="id-code">${Logic.escapeHtml(m.id)}</span></td>
          <td>${Logic.escapeHtml(m.title)}</td>
          <td>${Logic.escapeHtml(m.author || '-')}</td>
          <td>${categoryHtml}</td>
          <td class="col-tags">${tagsHtml}</td>
          <td class="col-compact-hide">${Logic.escapeHtml(scopeLabel)}</td>
          <td class="col-compact-hide">${Logic.escapeHtml(commercialLabel)}</td>
          <td class="col-memo">${Logic.escapeHtml(m.memo || '-')}</td>
          <td>
            <div class="action-stack">
              <button type="button" class="btn btn-sm" data-action="edit">編集</button>
            </div>
          </td>
          <td class="col-add">
            <button type="button" class="btn btn-sm" data-action="add-active" title="${addBtnTitle}">＋</button>
          </td>
          <td class="col-compact-hide col-manage">
            <div class="action-stack">
              <button type="button" class="btn btn-sm btn-muted" data-action="toggle-status">${statusBtnLabel}</button>
              <button type="button" class="btn btn-sm btn-danger" data-action="delete">削除</button>
            </div>
          </td>
        </tr>
      `;
    },

    buildEditingRowHtml(m) {
      const catOptions = ['<option value="">未分類</option>'].concat(
        State.data.categories.map((cat) => {
          const selected = cat === m.category ? 'selected' : '';
          return `<option value="${Logic.escapeHtml(cat)}" ${selected}>${Logic.escapeHtml(cat)}</option>`;
        })
      ).join('');

      const scopeOptions = Object.entries(CONSTANTS.USAGE_SCOPE_LABELS)
        .map(([val, label]) => {
          const selected = val === (m.usageScope || '') ? 'selected' : '';
          return `<option value="${val}" ${selected}>${label}</option>`;
        }).join('');

      const commercialOptions = Object.entries(CONSTANTS.COMMERCIAL_USE_LABELS)
        .map(([val, label]) => {
          const selected = val === (m.commercialUse || '') ? 'selected' : '';
          return `<option value="${val}" ${selected}>${label}</option>`;
        }).join('');

      const tagsStr = (m.tags || []).join(', ');
      const statusBtnLabel = m.status === 'unavailable' ? '公開復帰' : '公開終了';
      const isSelected = State.ui.selectedIds.has(m.id);

      return `
        <tr data-id="${Logic.escapeHtml(m.id)}" class="row-editing">
          <td class="col-check">
            <input type="checkbox" ${isSelected ? 'checked' : ''} disabled>
          </td>
          <td><span class="id-code">${Logic.escapeHtml(m.id)}</span></td>
          <td><input type="text" data-field="title" value="${Logic.escapeHtml(m.title)}" placeholder="タイトル（必須）"></td>
          <td><input type="text" data-field="author" value="${Logic.escapeHtml(m.author || '')}" placeholder="作者"></td>
          <td><select data-field="category">${catOptions}</select></td>
          <td class="col-tags"><input type="text" data-field="tags" value="${Logic.escapeHtml(tagsStr)}" placeholder="カンマ区切り"></td>
          <td class="col-compact-hide"><select data-field="usageScope">${scopeOptions}</select></td>
          <td class="col-compact-hide"><select data-field="commercialUse">${commercialOptions}</select></td>
          <td class="col-memo"><textarea class="inline-memo-textarea" data-field="memo" rows="2" placeholder="メモ（改行可）">${Logic.escapeHtml(m.memo || '')}</textarea></td>
          <td>
            <div class="action-stack">
              <button type="button" class="btn btn-sm btn-primary" data-action="save-edit">保存</button>
              <button type="button" class="btn btn-sm" data-action="cancel-edit">キャンセル</button>
            </div>
          </td>
          <td class="col-add">
            <button type="button" class="btn btn-sm" disabled>＋</button>
          </td>
          <td class="col-compact-hide col-manage">
            <div class="action-stack">
              <button type="button" class="btn btn-sm btn-muted" disabled>${statusBtnLabel}</button>
              <button type="button" class="btn btn-sm btn-danger" disabled>削除</button>
            </div>
          </td>
        </tr>
      `;
    },

    presetsView() {
      const listContainer = document.getElementById('preset-list-container');
      const detailSection = document.getElementById('preset-detail-section');
      const presets = State.data.presets;

      if (presets.length === 0) {
        listContainer.innerHTML =
          '<div class="active-empty">プリセットはまだありません。素材一覧で素材を選択し、一括操作バーから作成してください。</div>';
        State.ui.selectedPresetId = null;
        detailSection.hidden = true;
        return;
      }

      listContainer.innerHTML = presets.map((p) => {
        const isSelected = State.ui.selectedPresetId === p.id;
        const count = (p.materialIds || []).length;
        return `
          <div class="preset-card ${isSelected ? 'is-selected' : ''}" data-preset-id="${Logic.escapeHtml(p.id)}">
            <div class="preset-card-info">
              <span class="preset-card-title">${Logic.escapeHtml(p.name)}</span>
              <span class="preset-card-meta">${count}件の素材 / 作成: ${Logic.formatDateTime(p.createdAt)}</span>
            </div>
            <div class="preset-card-actions">
              <button type="button" class="btn btn-sm btn-primary" data-action="preset-apply-all">一括適用</button>
              <button type="button" class="btn btn-sm" data-action="preset-open-detail">詳細・編集</button>
              <button type="button" class="btn btn-sm btn-danger" data-action="preset-delete">削除</button>
            </div>
          </div>
        `;
      }).join('');

      const activePreset = State.ui.selectedPresetId
        ? Logic.findPresetById(State.ui.selectedPresetId)
        : null;

      if (!activePreset) {
        detailSection.hidden = true;
        return;
      }

      detailSection.hidden = false;
      document.getElementById('preset-detail-name-input').value = activePreset.name;

      const tbody = document.getElementById('preset-detail-table-body');
      const selectAll = document.getElementById('check-preset-select-all');
      const materials = (activePreset.materialIds || [])
        .map((id) => Logic.findMaterialById(id))
        .filter(Boolean);

      if (materials.length === 0) {
        selectAll.checked = false;
        selectAll.indeterminate = false;
        selectAll.disabled = true;
        tbody.innerHTML = `
          <tr>
            <td colspan="9" class="empty-row">このプリセットに登録されている素材はありません。</td>
          </tr>
        `;
        return;
      }

      selectAll.disabled = false;
      const selectedCount = materials.filter((m) => State.ui.presetSelectedIds.has(m.id)).length;
      selectAll.checked = selectedCount === materials.length;
      selectAll.indeterminate = selectedCount > 0 && selectedCount < materials.length;

      tbody.innerHTML = materials.map((m) => {
        const isEditing =
          State.ui.editingContext === 'preset' && State.ui.editingMaterialId === m.id;
        return isEditing
          ? this.buildPresetEditingRowHtml(m)
          : this.buildPresetNormalRowHtml(m);
      }).join('');
    },

    buildPresetNormalRowHtml(m) {
      const isUnavailable = m.status === 'unavailable';
      const isSelected = State.ui.presetSelectedIds.has(m.id);
      const bgAttrs = this.buildRowCategoryBgAttrs(m.category);
      const rowClasses = [];
      if (bgAttrs.cls) rowClasses.push(bgAttrs.cls);
      if (isUnavailable) rowClasses.push('row-unavailable');
      if (isSelected) rowClasses.push('row-selected');

      const catColor = Logic.getCategoryColor(m.category);
      const categoryHtml = m.category
        ? `<span class="badge-category" style="background:${catColor};">${Logic.escapeHtml(m.category)}</span>`
        : '<span class="helper-text">未分類</span>';

      const tagsHtml = (m.tags || []).length > 0
        ? m.tags.map((t) => `<span class="tag-chip">${Logic.escapeHtml(t)}</span>`).join('')
        : '<span class="helper-text">-</span>';

      return `
        <tr data-id="${Logic.escapeHtml(m.id)}" class="${rowClasses.join(' ')}" ${bgAttrs.style}>
          <td class="col-check">
            <input type="checkbox" data-action="preset-select-row" ${isSelected ? 'checked' : ''}>
          </td>
          <td><span class="id-code">${Logic.escapeHtml(m.id)}</span></td>
          <td>${Logic.escapeHtml(m.title)}</td>
          <td>${Logic.escapeHtml(m.author || '-')}</td>
          <td>${categoryHtml}</td>
          <td class="col-tags">${tagsHtml}</td>
          <td class="col-memo">${Logic.escapeHtml(m.memo || '-')}</td>
          <td>
            <div class="action-stack">
              <button type="button" class="btn btn-sm" data-action="preset-edit-material">編集</button>
              <button type="button" class="btn btn-sm btn-danger" data-action="preset-remove-material">除外</button>
            </div>
          </td>
          <td class="col-add">
            <button type="button" class="btn btn-sm" data-action="preset-add-active" title="使用素材リストへ追加">＋</button>
          </td>
        </tr>
      `;
    },

    buildPresetEditingRowHtml(m) {
      const catOptions = ['<option value="">未分類</option>'].concat(
        State.data.categories.map((cat) => {
          const selected = cat === m.category ? 'selected' : '';
          return `<option value="${Logic.escapeHtml(cat)}" ${selected}>${Logic.escapeHtml(cat)}</option>`;
        })
      ).join('');

      const tagsStr = (m.tags || []).join(', ');
      const isSelected = State.ui.presetSelectedIds.has(m.id);

      return `
        <tr data-id="${Logic.escapeHtml(m.id)}" class="row-editing">
          <td class="col-check">
            <input type="checkbox" ${isSelected ? 'checked' : ''} disabled>
          </td>
          <td><span class="id-code">${Logic.escapeHtml(m.id)}</span></td>
          <td><input type="text" data-field="title" value="${Logic.escapeHtml(m.title)}" placeholder="タイトル（必須）"></td>
          <td><input type="text" data-field="author" value="${Logic.escapeHtml(m.author || '')}" placeholder="作者"></td>
          <td><select data-field="category">${catOptions}</select></td>
          <td class="col-tags"><input type="text" data-field="tags" value="${Logic.escapeHtml(tagsStr)}" placeholder="カンマ区切り"></td>
          <td class="col-memo"><textarea class="inline-memo-textarea" data-field="memo" rows="2" placeholder="メモ（改行可）">${Logic.escapeHtml(m.memo || '')}</textarea></td>
          <td>
            <div class="action-stack">
              <button type="button" class="btn btn-sm btn-primary" data-action="preset-save-edit">保存</button>
              <button type="button" class="btn btn-sm" data-action="preset-cancel-edit">キャンセル</button>
            </div>
          </td>
          <td class="col-add">
            <button type="button" class="btn btn-sm" disabled>＋</button>
          </td>
        </tr>
      `;
    },

    historiesView() {
      const container = document.getElementById('history-list-container');
      const clearAllBtn = document.getElementById('btn-clear-all-histories');
      const histories = State.data.histories;

      clearAllBtn.disabled = histories.length === 0;

      if (histories.length === 0) {
        container.innerHTML =
          '<div class="active-empty">出力履歴はありません。右ペインの「IDをコピー」を実行すると自動的に記録されます。</div>';
        return;
      }

      container.innerHTML = histories.map((h) => {
        const isExpanded = State.ui.expandedHistoryIds.has(h.id);
        const ids = h.materialIds || [];
        let detailHtml = '';

        if (isExpanded) {
          const items = ids.map((id) => {
            const m = Logic.findMaterialById(id);
            if (!m) {
              return `
                <li class="history-detail-item is-missing">
                  <span class="id-code">${Logic.escapeHtml(id)}</span>
                  <span>[削除済み素材]</span>
                </li>
              `;
            }
            const catColor = Logic.getCategoryColor(m.category);
            const catBadge = m.category
              ? `<span class="badge-category" style="background:${catColor};">${Logic.escapeHtml(m.category)}</span>`
              : '';
            return `
              <li class="history-detail-item">
                <span class="id-code">${Logic.escapeHtml(m.id)}</span>
                ${catBadge}
                <span>${Logic.escapeHtml(m.title)}</span>
                <span class="helper-text">(${Logic.escapeHtml(m.author || '作者未設定')})</span>
              </li>
            `;
          }).join('');
          detailHtml = `<ul class="history-detail-list">${items}</ul>`;
        }

        return `
          <div class="history-card" data-history-id="${Logic.escapeHtml(h.id)}">
            <div class="history-card-top">
              <span class="history-card-meta">
                ${Logic.formatDateTime(h.copiedAt)}（${ids.length}件）
              </span>
              <div class="history-card-actions">
                <button type="button" class="btn btn-sm" data-action="history-toggle-detail">
                  ${isExpanded ? '詳細を閉じる' : '詳細を表示'}
                </button>
                <button type="button" class="btn btn-sm btn-primary" data-action="history-restore">
                  使用素材リストへ追加
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-action="history-delete">
                  削除
                </button>
              </div>
            </div>
            <div class="history-card-ids">${Logic.escapeHtml(ids.join(' '))}</div>
            ${detailHtml}
          </div>
        `;
      }).join('');
    },

    settingsControls() {
      const s = State.data.settings;
      document.getElementById('setting-theme').value = s.theme === 'dark' ? 'dark' : 'light';
      document.getElementById('setting-enter-to-save').value = s.enterToSave !== false ? 'true' : 'false';
      document.getElementById('setting-unavailable-policy').value =
        s.unavailableCopyPolicy === 'exclude' ? 'exclude' : 'warn';
      document.getElementById('setting-history-limit').value = Number(s.historyLimit) || 20;
      document.getElementById('setting-default-collapsed').checked = Boolean(s.defaultRegisterCollapsed);
      document.getElementById('setting-hide-unavailable-default').checked = Boolean(s.hideUnavailableByDefault);
    },

    categoryManagement() {
      const tbody = document.getElementById('category-list-body');
      const categories = State.data.categories;

      if (categories.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="4" class="empty-row">カテゴリが登録されていません。上の入力欄から追加してください。</td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = categories.map((cat) => {
        const count = Logic.countMaterialsByCategory(cat);
        const color = Logic.getCategoryColor(cat);
        return `
          <tr data-category="${Logic.escapeHtml(cat)}">
            <td>
              <span class="badge-category" style="background:${color};">${Logic.escapeHtml(cat)}</span>
            </td>
            <td class="col-cat-color">
              <div class="cat-color-group">
                <input type="color" class="cat-color-picker" data-action="change-category-color" value="${color}" title="カテゴリ色を変更">
                <button type="button" class="btn btn-sm" data-action="reset-category-color">初期色</button>
              </div>
            </td>
            <td class="col-cat-count">${count} 件</td>
            <td class="col-cat-actions">
              <div class="cat-action-group">
                <button type="button" class="btn btn-sm" data-action="filter-by-category">一覧で絞り込む</button>
                <button type="button" class="btn btn-sm btn-danger" data-action="delete-category">削除</button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    },

    activeList() {
      const listEl = document.getElementById('active-list');
      const titleEl = document.getElementById('active-list-title');
      const outputEl = document.getElementById('output-ids');
      const clearBtn = document.getElementById('btn-clear-active-list');
      const ids = State.data.activeMaterialIds;

      titleEl.textContent = `使用素材リスト（${ids.length}件）`;
      outputEl.value = Logic.buildOutputIdString();
      clearBtn.disabled = ids.length === 0;

      if (ids.length === 0) {
        listEl.innerHTML = '<div class="active-empty">一覧の「＋」ボタンから素材を追加してください。</div>';
        return;
      }

      listEl.innerHTML = ids.map((id) => {
        const m = Logic.findMaterialById(id);
        if (!m) return '';
        const isUnavailable = m.status === 'unavailable';
        const catColor = Logic.getCategoryColor(m.category);
        const catHtml = m.category
          ? `<span class="badge-category" style="background:${catColor};">${Logic.escapeHtml(m.category)}</span>`
          : '';
        const statusNote = isUnavailable ? ' <span class="helper-text">[公開終了]</span>' : '';

        return `
          <div class="active-item ${isUnavailable ? 'is-unavailable' : ''}" data-id="${Logic.escapeHtml(m.id)}">
            <div class="active-item-top">
              <span class="id-code">${Logic.escapeHtml(m.id)}${statusNote}</span>
              ${catHtml}
            </div>
            <div class="active-item-title" title="${Logic.escapeHtml(m.title)}">${Logic.escapeHtml(m.title)}</div>
            <div class="active-item-author">作者: ${Logic.escapeHtml(m.author || '未設定')}</div>
            <div class="active-item-actions">
              <button type="button" class="btn btn-sm" data-action="active-jump">素材に移動</button>
              <button type="button" class="btn btn-sm btn-danger" data-action="active-remove">リストから削除</button>
            </div>
          </div>
        `;
      }).join('');
    },

    storageGauge() {
      const info = Storage.getUsageInfo();
      const textEl = document.getElementById('storage-usage-text');
      const fillEl = document.getElementById('storage-gauge-fill');

      textEl.textContent = `${info.percent}%（${info.mb.toFixed(2)}MB / ${info.limitMb.toFixed(1)}MB）`;
      fillEl.style.width = `${info.percent}%`;
      fillEl.classList.remove('is-warn', 'is-danger');

      if (info.ratio >= CONSTANTS.STORAGE_DANGER_RATIO) {
        fillEl.classList.add('is-danger');
      } else if (info.ratio >= CONSTANTS.STORAGE_WARN_RATIO) {
        fillEl.classList.add('is-warn');
      }
    },

    showToast(message, type = 'info') {
      const toastEl = document.getElementById('toast');
      toastEl.textContent = message;
      toastEl.className = 'toast is-visible';
      if (type === 'warn') toastEl.classList.add('is-warn');
      if (type === 'error') toastEl.classList.add('is-error');

      if (State.ui.toastTimerId) {
        clearTimeout(State.ui.toastTimerId);
      }
      State.ui.toastTimerId = setTimeout(() => {
        toastEl.classList.remove('is-visible');
      }, 3200);
    }
  };

  /* ==========================================================================
     6. Events（イベント登録と各層の調停）
     ========================================================================== */
  const Events = {
    confirmDiscardEditingIfNeeded() {
      if (!State.ui.editingMaterialId) return true;
      const ok = confirm('編集中の内容が保存されていません。破棄してよろしいですか？');
      if (ok) {
        State.ui.editingMaterialId = null;
        State.ui.editingContext = null;
      }
      return ok;
    },

    commitAndRender() {
      Storage.save(State.data);
      Render.all();
    },

    /**
     * 検索・絞り込み条件の適用（他ビュー選択中でも素材一覧へ自動遷移しない）
     */
    applyFilterChange(updater) {
      if (!this.confirmDiscardEditingIfNeeded()) return false;
      updater();
      State.ui.selectedIds.clear();
      Render.all();
      return true;
    },

    /**
     * 左ペイン検索欄の現在値を一括反映（Enter押下 / 検索ボタン押下時）
     */
    submitSearchFilters() {
      const catVal = document.getElementById('filter-category').value;
      const tagVal = document.getElementById('filter-tag').value;
      const kwVal = document.getElementById('filter-keyword').value;

      const ok = this.applyFilterChange(() => {
        State.ui.filterCategory = catVal;
        State.ui.filterTag = tagVal;
        State.ui.filterKeyword = kwVal;
      });
      if (!ok) return;

    },

    bindAll() {
      // 1. 右ペイン開閉ボタン
      document.getElementById('btn-toggle-right-pane').addEventListener('click', () => {
        State.ui.rightPaneOpen = !State.ui.rightPaneOpen;
        Render.layout();
      });

      // 2. 左ペインナビゲーション切替
      document.getElementById('nav-list').addEventListener('click', (e) => {
        const btn = e.target.closest('.nav-btn');
        if (!btn) return;
        const targetView = btn.dataset.view;
        if (targetView === State.ui.currentView) return;
        if (!this.confirmDiscardEditingIfNeeded()) return;

        State.ui.currentView = targetView;
        Render.all();
      });

      // 3. 左ペイン検索・絞り込み（カテゴリ即時反映 / テキストはIME変換中を避けEnterまたは検索ボタンで反映）
      document.getElementById('filter-category').addEventListener('change', (e) => {
        const ok = this.applyFilterChange(() => {
          State.ui.filterCategory = e.target.value;
        });
        if (!ok) e.target.value = State.ui.filterCategory;
      });

      const handleSearchKeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          this.submitSearchFilters();
        }
      };
      document.getElementById('filter-tag').addEventListener('keydown', handleSearchKeydown);
      document.getElementById('filter-keyword').addEventListener('keydown', handleSearchKeydown);

      document.getElementById('btn-apply-filters').addEventListener('click', () => {
        this.submitSearchFilters();
      });

      document.getElementById('btn-reset-filters').addEventListener('click', () => {
        const catEl = document.getElementById('filter-category');
        const tagEl = document.getElementById('filter-tag');
        const kwEl = document.getElementById('filter-keyword');
        const hasAnyInputOrFilter =
          Boolean(State.ui.filterCategory) ||
          Boolean(State.ui.filterTag) ||
          Boolean(State.ui.filterKeyword) ||
          Boolean(catEl.value) ||
          Boolean(tagEl.value) ||
          Boolean(kwEl.value);

        if (!hasAnyInputOrFilter) {
          Render.showToast('検索条件はすでに初期状態です。');
          return;
        }
        const ok = this.applyFilterChange(() => {
          State.ui.filterCategory = '';
          State.ui.filterTag = '';
          State.ui.filterKeyword = '';
        });
        if (ok) {
          Render.syncFilterInputs();
          Render.showToast('検索・絞り込み条件をリセットしました。');
        }
      });

      // 4. 新規登録パネル（ID自動抽出 ＋ ID入力欄の空白文字排除）
      const rawInputEl = document.getElementById('reg-raw-input');
      const idInputEl = document.getElementById('reg-id-input');
      rawInputEl.addEventListener('input', () => {
        idInputEl.value = Logic.extractMaterialId(rawInputEl.value, 'niconico');
      });

      idInputEl.addEventListener('input', () => {
        const cleaned = Logic.stripWhitespace(idInputEl.value);
        if (cleaned !== idInputEl.value) {
          idInputEl.value = cleaned;
          Render.showToast('IDに空白文字は入力できません。', 'warn');
        }
      });

      // 新規登録パネルのメモ欄も設定（enterToSave）に従って保存・改行を切り替え
      document.getElementById('reg-memo').addEventListener('keydown', (e) => {
        const keyAction = Logic.getInlineEditKeyAction(e, State.data.settings);
        if (keyAction === 'save') {
          e.preventDefault();
          document.getElementById('register-form').requestSubmit();
        }
      });

      document.getElementById('register-form').addEventListener('submit', (e) => {
        e.preventDefault();
        if (!this.confirmDiscardEditingIfNeeded()) return;

        const rawIdVal = idInputEl.value;
        if (/[\s\u3000]/.test(rawIdVal)) {
          Render.showToast('IDに空白文字は使用できません。', 'warn');
          idInputEl.value = Logic.stripWhitespace(rawIdVal);
          idInputEl.focus();
          return;
        }

        const id = rawIdVal.trim().toLowerCase();
        const title = document.getElementById('reg-title').value.trim();

        if (!id) {
          Render.showToast('IDを入力してください。', 'warn');
          idInputEl.focus();
          return;
        }
        if (!title) {
          Render.showToast('タイトルを入力してください。', 'warn');
          document.getElementById('reg-title').focus();
          return;
        }
        if (Logic.isDuplicateId(id)) {
          Render.showToast(`ID「${id}」は既に登録されています。`, 'error');
          idInputEl.focus();
          return;
        }

        State.data.materials.push({
          id,
          source: 'niconico',
          url: '',
          title,
          author: document.getElementById('reg-author').value.trim(),
          category: document.getElementById('reg-category').value,
          tags: Logic.parseTags(document.getElementById('reg-tags').value),
          usageScope: document.getElementById('reg-scope').value,
          commercialUse: document.getElementById('reg-commercial').value,
          memo: document.getElementById('reg-memo').value.trim(),
          status: 'active',
          createdAt: new Date().toISOString()
        });

        e.target.reset();
        this.commitAndRender();
        Render.showToast(`素材「${id}」を登録しました。`);
      });

      // 5. 操作バー
      document.getElementById('sort-order').addEventListener('change', (e) => {
        if (!this.confirmDiscardEditingIfNeeded()) {
          e.target.value = State.ui.sortOrder;
          return;
        }
        State.ui.sortOrder = e.target.value;
        Render.all();
      });

      document.getElementById('toggle-hide-unavailable').addEventListener('change', (e) => {
        const ok = this.applyFilterChange(() => {
          State.ui.hideUnavailable = e.target.checked;
        });
        if (!ok) e.target.checked = State.ui.hideUnavailable;
      });

      // 6. 全選択／全解除チェックボックス
      document.getElementById('check-select-all').addEventListener('change', (e) => {
        const visibleMaterials = Logic.getVisibleMaterials();
        if (e.target.checked) {
          visibleMaterials.forEach((m) => State.ui.selectedIds.add(m.id));
        } else {
          visibleMaterials.forEach((m) => State.ui.selectedIds.delete(m.id));
        }
        Render.bulkActionBar();
        Render.materialTable();
      });

      // 7. 一括操作バー
      document.getElementById('btn-bulk-clear-selection').addEventListener('click', () => {
        State.ui.selectedIds.clear();
        Render.bulkActionBar();
        Render.materialTable();
      });

      document.getElementById('btn-bulk-add-active').addEventListener('click', () => {
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const { addedCount, unavailableCount } = Logic.bulkAddToActiveList(ids);
        this.commitAndRender();

        if (addedCount === 0) {
          Render.showToast('選択中の素材はすべて使用素材リストに追加済みです。');
        } else if (unavailableCount > 0) {
          Render.showToast(
            `${addedCount}件を使用素材リストへ追加しました（※公開終了素材が ${unavailableCount} 件含まれています）`,
            'warn'
          );
        } else {
          Render.showToast(`${addedCount}件を使用素材リストへ追加しました。`);
        }
      });

      document.getElementById('btn-bulk-add-tags').addEventListener('click', () => {
        if (!this.confirmDiscardEditingIfNeeded()) return;
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const tagInput = document.getElementById('bulk-tag-input');
        const tags = Logic.parseTags(tagInput.value);
        if (tags.length === 0) {
          Render.showToast('追加するタグを入力してください。', 'warn');
          tagInput.focus();
          return;
        }

        const updatedCount = Logic.bulkAddTags(ids, tags);
        tagInput.value = '';
        this.commitAndRender();
        Render.showToast(`${updatedCount}件の素材にタグを登録しました。`);
      });

      document.getElementById('btn-bulk-change-category').addEventListener('click', () => {
        if (!this.confirmDiscardEditingIfNeeded()) return;
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const targetCat = document.getElementById('bulk-category-select').value;
        const count = Logic.bulkChangeCategory(ids, targetCat);
        const label = targetCat || '未分類';
        this.commitAndRender();
        Render.showToast(`${count}件のカテゴリを「${label}」に変更しました。`);
      });

      document.getElementById('btn-bulk-clear-memo').addEventListener('click', () => {
        if (!this.confirmDiscardEditingIfNeeded()) return;
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const ok = confirm(`選択中の ${ids.length} 件のメモを一括削除しますか？`);
        if (!ok) return;

        const clearedCount = Logic.bulkClearMemo(ids);
        this.commitAndRender();
        Render.showToast(`${clearedCount}件のメモを削除しました。`);
      });

      document.getElementById('btn-bulk-delete').addEventListener('click', () => {
        if (!this.confirmDiscardEditingIfNeeded()) return;
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const ok = confirm(
          `選択中の ${ids.length} 件の素材を一括削除しますか？\n※使用素材リストやプリセットからも自動的に除外されます。`
        );
        if (!ok) return;

        Logic.bulkRemoveMaterials(ids);
        this.commitAndRender();
        Render.showToast(`${ids.length}件の素材を削除しました。`);
      });

      document.getElementById('btn-bulk-create-preset').addEventListener('click', () => {
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const nameInput = document.getElementById('bulk-preset-name');
        const name = nameInput.value.trim();
        if (!name) {
          Render.showToast('新規プリセット名を入力してください。', 'warn');
          nameInput.focus();
          return;
        }
        if (State.data.presets.some((p) => p.name === name)) {
          Render.showToast(`プリセット「${name}」は既に存在します。`, 'error');
          nameInput.focus();
          return;
        }

        State.data.presets.push({
          id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          materialIds: [...ids],
          createdAt: new Date().toISOString()
        });
        nameInput.value = '';
        this.commitAndRender();
        Render.showToast(`プリセット「${name}」（${ids.length}件）を作成しました。`);
      });

      document.getElementById('btn-bulk-add-preset').addEventListener('click', () => {
        const ids = Array.from(State.ui.selectedIds);
        if (ids.length === 0) return;

        const presetId = document.getElementById('bulk-preset-select').value;
        const preset = Logic.findPresetById(presetId);
        if (!preset) return;

        const existing = new Set(preset.materialIds || []);
        let added = 0;
        ids.forEach((id) => {
          if (!existing.has(id)) {
            preset.materialIds.push(id);
            existing.add(id);
            added++;
          }
        });
        this.commitAndRender();
        if (added === 0) {
          Render.showToast(`選択中の素材はすべて「${preset.name}」に登録済みです。`);
        } else {
          Render.showToast(`「${preset.name}」へ ${added} 件の素材を追加しました。`);
        }
      });

      // 8. 素材一覧テーブル内のイベント
      const tbody = document.getElementById('material-table-body');
      tbody.addEventListener('change', (e) => {
        const checkbox = e.target.closest('input[data-action="select-row"]');
        if (!checkbox) return;
        const tr = checkbox.closest('tr[data-id]');
        if (!tr) return;

        const materialId = tr.dataset.id;
        if (checkbox.checked) {
          State.ui.selectedIds.add(materialId);
        } else {
          State.ui.selectedIds.delete(materialId);
        }
        Render.bulkActionBar();
        Render.materialTable();
      });

      tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const tr = btn.closest('tr[data-id]');
        if (!tr) return;

        const materialId = tr.dataset.id;
        const action = btn.dataset.action;

        if (action === 'edit') {
          if (State.ui.editingMaterialId && State.ui.editingMaterialId !== materialId) {
            if (!this.confirmDiscardEditingIfNeeded()) return;
          }
          State.ui.editingMaterialId = materialId;
          State.ui.editingContext = 'materials';
          Render.materialTable();
          const titleInput = tbody.querySelector(`tr[data-id="${CSS.escape(materialId)}"] input[data-field="title"]`);
          if (titleInput) titleInput.focus();
        } else if (action === 'cancel-edit') {
          State.ui.editingMaterialId = null;
          State.ui.editingContext = null;
          Render.materialTable();
        } else if (action === 'save-edit') {
          this.saveInlineEdit(tr, materialId, true);
        } else if (action === 'add-active') {
          this.addToActiveList(materialId);
        } else if (action === 'toggle-status') {
          this.toggleMaterialStatus(materialId);
        } else if (action === 'delete') {
          this.deleteMaterial(materialId);
        }
      });

      tbody.addEventListener('keydown', (e) => {
        const tr = e.target.closest('tr.row-editing');
        if (!tr) return;

        const keyAction = Logic.getInlineEditKeyAction(e, State.data.settings);
        if (keyAction === 'save') {
          e.preventDefault();
          this.saveInlineEdit(tr, tr.dataset.id, true);
        } else if (keyAction === 'cancel') {
          e.preventDefault();
          State.ui.editingMaterialId = null;
          State.ui.editingContext = null;
          Render.materialTable();
        }
      });

      // 9. プリセット一覧・詳細ビューのイベント
      document.getElementById('preset-list-container').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const card = btn.closest('.preset-card[data-preset-id]');
        if (!card) return;

        const presetId = card.dataset.presetId;
        const preset = Logic.findPresetById(presetId);
        if (!preset) return;

        const action = btn.dataset.action;
        if (action === 'preset-open-detail') {
          if (!this.confirmDiscardEditingIfNeeded()) return;
          State.ui.selectedPresetId = presetId;
          State.ui.presetSelectedIds.clear();
          Render.presetsView();
        } else if (action === 'preset-apply-all') {
          this.applyIdsToActiveList(preset.materialIds || [], `プリセット「${preset.name}」`);
        } else if (action === 'preset-delete') {
          if (!this.confirmDiscardEditingIfNeeded()) return;
          const ok = confirm(`プリセット「${preset.name}」を削除しますか？\n※素材データ自体は削除されません。`);
          if (!ok) return;
          State.data.presets = State.data.presets.filter((p) => p.id !== presetId);
          if (State.ui.selectedPresetId === presetId) {
            State.ui.selectedPresetId = null;
            State.ui.presetSelectedIds.clear();
          }
          this.commitAndRender();
          Render.showToast(`プリセット「${preset.name}」を削除しました。`);
        }
      });

      document.getElementById('preset-rename-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const preset = Logic.findPresetById(State.ui.selectedPresetId);
        if (!preset) return;

        const input = document.getElementById('preset-detail-name-input');
        const newName = input.value.trim();
        if (!newName) {
          Render.showToast('プリセット名を入力してください。', 'warn');
          input.focus();
          return;
        }
        if (State.data.presets.some((p) => p.id !== preset.id && p.name === newName)) {
          Render.showToast(`プリセット「${newName}」は既に存在します。`, 'error');
          input.focus();
          return;
        }

        preset.name = newName;
        this.commitAndRender();
        Render.showToast(`プリセット名を「${newName}」に変更しました。`);
      });

      document.getElementById('btn-preset-apply-all').addEventListener('click', () => {
        const preset = Logic.findPresetById(State.ui.selectedPresetId);
        if (!preset) return;
        this.applyIdsToActiveList(preset.materialIds || [], `プリセット「${preset.name}」`);
      });

      document.getElementById('btn-preset-apply-selected').addEventListener('click', () => {
        const ids = Array.from(State.ui.presetSelectedIds);
        if (ids.length === 0) {
          Render.showToast('追加する素材にチェックを入れてください。', 'warn');
          return;
        }
        this.applyIdsToActiveList(ids, '選択した素材');
      });

      document.getElementById('btn-preset-close-detail').addEventListener('click', () => {
        if (!this.confirmDiscardEditingIfNeeded()) return;
        State.ui.selectedPresetId = null;
        State.ui.presetSelectedIds.clear();
        Render.presetsView();
      });

      document.getElementById('check-preset-select-all').addEventListener('change', (e) => {
        const preset = Logic.findPresetById(State.ui.selectedPresetId);
        if (!preset) return;
        const ids = preset.materialIds || [];
        if (e.target.checked) {
          ids.forEach((id) => State.ui.presetSelectedIds.add(id));
        } else {
          State.ui.presetSelectedIds.clear();
        }
        Render.presetsView();
      });

      const presetTbody = document.getElementById('preset-detail-table-body');
      presetTbody.addEventListener('change', (e) => {
        const checkbox = e.target.closest('input[data-action="preset-select-row"]');
        if (!checkbox) return;
        const tr = checkbox.closest('tr[data-id]');
        if (!tr) return;
        if (checkbox.checked) {
          State.ui.presetSelectedIds.add(tr.dataset.id);
        } else {
          State.ui.presetSelectedIds.delete(tr.dataset.id);
        }
        Render.presetsView();
      });

      presetTbody.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const tr = btn.closest('tr[data-id]');
        if (!tr) return;

        const materialId = tr.dataset.id;
        const action = btn.dataset.action;

        if (action === 'preset-edit-material') {
          if (State.ui.editingMaterialId && State.ui.editingMaterialId !== materialId) {
            if (!this.confirmDiscardEditingIfNeeded()) return;
          }
          State.ui.editingMaterialId = materialId;
          State.ui.editingContext = 'preset';
          Render.presetsView();
          const titleInput = presetTbody.querySelector(`tr[data-id="${CSS.escape(materialId)}"] input[data-field="title"]`);
          if (titleInput) titleInput.focus();
        } else if (action === 'preset-cancel-edit') {
          State.ui.editingMaterialId = null;
          State.ui.editingContext = null;
          Render.presetsView();
        } else if (action === 'preset-save-edit') {
          this.saveInlineEdit(tr, materialId, false);
        } else if (action === 'preset-add-active') {
          this.addToActiveList(materialId);
        } else if (action === 'preset-remove-material') {
          const preset = Logic.findPresetById(State.ui.selectedPresetId);
          if (!preset) return;
          preset.materialIds = (preset.materialIds || []).filter((id) => id !== materialId);
          State.ui.presetSelectedIds.delete(materialId);
          this.commitAndRender();
          Render.showToast(`「${materialId}」をプリセットから除外しました。`);
        }
      });

      presetTbody.addEventListener('keydown', (e) => {
        const tr = e.target.closest('tr.row-editing');
        if (!tr) return;

        const keyAction = Logic.getInlineEditKeyAction(e, State.data.settings);
        if (keyAction === 'save') {
          e.preventDefault();
          this.saveInlineEdit(tr, tr.dataset.id, false);
        } else if (keyAction === 'cancel') {
          e.preventDefault();
          State.ui.editingMaterialId = null;
          State.ui.editingContext = null;
          Render.presetsView();
        }
      });

      // 10. 出力履歴ビューのイベント
      document.getElementById('btn-clear-all-histories').addEventListener('click', () => {
        if (State.data.histories.length === 0) return;
        const ok = confirm('出力履歴をすべて削除しますか？');
        if (!ok) return;
        State.data.histories = [];
        State.ui.expandedHistoryIds.clear();
        this.commitAndRender();
        Render.showToast('出力履歴をすべて削除しました。');
      });

      document.getElementById('history-list-container').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const card = btn.closest('.history-card[data-history-id]');
        if (!card) return;

        const historyId = card.dataset.historyId;
        const history = State.data.histories.find((h) => h.id === historyId);
        if (!history) return;

        const action = btn.dataset.action;
        if (action === 'history-toggle-detail') {
          if (State.ui.expandedHistoryIds.has(historyId)) {
            State.ui.expandedHistoryIds.delete(historyId);
          } else {
            State.ui.expandedHistoryIds.add(historyId);
          }
          Render.historiesView();
        } else if (action === 'history-restore') {
          const { addedCount, unavailableCount, missingCount } = Logic.bulkAddToActiveList(
            history.materialIds || []
          );
          this.commitAndRender();

          const notes = [];
          if (missingCount > 0) notes.push(`削除済み ${missingCount} 件はスキップ`);
          if (unavailableCount > 0) notes.push(`公開終了 ${unavailableCount} 件を含む`);
          const suffix = notes.length > 0 ? `（※${notes.join(' / ')}）` : '';

          if (addedCount === 0 && missingCount === 0) {
            Render.showToast('履歴内の素材はすべて使用素材リストに追加済みです。');
          } else {
            Render.showToast(
              `履歴から ${addedCount} 件を使用素材リストへ追加しました。${suffix}`,
              missingCount > 0 || unavailableCount > 0 ? 'warn' : 'info'
            );
          }
        } else if (action === 'history-delete') {
          State.data.histories = State.data.histories.filter((h) => h.id !== historyId);
          State.ui.expandedHistoryIds.delete(historyId);
          this.commitAndRender();
          Render.showToast('履歴を1件削除しました。');
        }
      });

      // 11. 設定ビュー：動作・表示設定
      document.getElementById('setting-theme').addEventListener('change', (e) => {
        State.data.settings.theme = e.target.value === 'dark' ? 'dark' : 'light';
        this.commitAndRender();
      });

      document.getElementById('setting-enter-to-save').addEventListener('change', (e) => {
        State.data.settings.enterToSave = e.target.value === 'true';
        this.commitAndRender();
      });

      document.getElementById('setting-unavailable-policy').addEventListener('change', (e) => {
        State.data.settings.unavailableCopyPolicy = e.target.value === 'exclude' ? 'exclude' : 'warn';
        this.commitAndRender();
      });

      document.getElementById('setting-history-limit').addEventListener('change', (e) => {
        const val = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 20));
        State.data.settings.historyLimit = val;
        if (State.data.histories.length > val) {
          State.data.histories = State.data.histories.slice(0, val);
        }
        this.commitAndRender();
        Render.showToast(`履歴の保存上限を ${val} 件に設定しました。`);
      });

      document.getElementById('setting-default-collapsed').addEventListener('change', (e) => {
        State.data.settings.defaultRegisterCollapsed = e.target.checked;
        this.commitAndRender();
      });

      document.getElementById('setting-hide-unavailable-default').addEventListener('change', (e) => {
        State.data.settings.hideUnavailableByDefault = e.target.checked;
        this.commitAndRender();
      });

      // 12. 設定ビュー：カテゴリ管理・色変更
      document.getElementById('category-add-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('settings-new-category');
        const name = input.value.trim();

        if (!name) {
          Render.showToast('カテゴリ名を入力してください。', 'warn');
          input.focus();
          return;
        }
        if (State.data.categories.includes(name)) {
          Render.showToast(`カテゴリ「${name}」は既に存在します。`, 'error');
          input.focus();
          return;
        }

        State.data.categories.push(name);
        input.value = '';
        this.commitAndRender();
        Render.showToast(`カテゴリ「${name}」を追加しました。`);
      });

      const catTbody = document.getElementById('category-list-body');
      catTbody.addEventListener('change', (e) => {
        const picker = e.target.closest('input[data-action="change-category-color"]');
        if (!picker) return;
        const tr = picker.closest('tr[data-category]');
        if (!tr) return;

        const categoryName = tr.dataset.category;
        State.data.settings.categoryColors[categoryName] = picker.value;
        this.commitAndRender();
      });

      catTbody.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const tr = btn.closest('tr[data-category]');
        if (!tr) return;

        const categoryName = tr.dataset.category;
        const action = btn.dataset.action;

        if (action === 'filter-by-category') {
          State.ui.filterCategory = categoryName;
          State.ui.selectedIds.clear();
          State.ui.currentView = 'materials';
          Render.all();
          Render.syncFilterInputs();
        } else if (action === 'reset-category-color') {
          if (CONSTANTS.DEFAULT_CATEGORY_COLORS[categoryName]) {
            State.data.settings.categoryColors[categoryName] = CONSTANTS.DEFAULT_CATEGORY_COLORS[categoryName];
          } else {
            delete State.data.settings.categoryColors[categoryName];
          }
          this.commitAndRender();
          Render.showToast(`カテゴリ「${categoryName}」の色を初期色に戻しました。`);
        } else if (action === 'delete-category') {
          const linkedCount = Logic.countMaterialsByCategory(categoryName);
          if (linkedCount > 0) {
            Render.showToast(
              `カテゴリ「${categoryName}」は ${linkedCount} 件の素材で使用中のため削除できません。先に別カテゴリへ変更してください。`,
              'error'
            );
            return;
          }

          const ok = confirm(`カテゴリ「${categoryName}」を削除しますか？`);
          if (!ok) return;

          State.data.categories = State.data.categories.filter((c) => c !== categoryName);
          if (State.ui.filterCategory === categoryName) {
            State.ui.filterCategory = '';
          }
          this.commitAndRender();
          Render.showToast(`カテゴリ「${categoryName}」を削除しました。`);
        }
      });

      // 13. 設定ビュー：データ管理（JSON/CSVエクスポート・JSONインポート）
      document.getElementById('btn-export-json').addEventListener('click', () => {
        const jsonStr = JSON.stringify(State.data, null, 2);
        const filename = `niconico_materials_backup_${Logic.formatDateStamp()}.json`;
        Logic.downloadFile(jsonStr, filename, 'application/json');
        Render.showToast(`JSONバックアップ（${filename}）を出力しました。`);
      });

      document.getElementById('btn-export-csv').addEventListener('click', () => {
        const csvStr = Logic.buildMaterialsCsv();
        const filename = `niconico_materials_${Logic.formatDateStamp()}.csv`;
        Logic.downloadFile(csvStr, filename, 'text/csv;charset=utf-8;');
        Render.showToast(`CSVファイル（${filename}）を出力しました。`);
      });

      document.getElementById('btn-import-json').addEventListener('click', () => {
        const fileInput = document.getElementById('import-json-file');
        const file = fileInput.files && fileInput.files[0];
        if (!file) {
          Render.showToast('インポートするJSONファイルを選択してください。', 'warn');
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          let parsed;
          try {
            parsed = JSON.parse(String(reader.result || ''));
          } catch (_err) {
            Render.showToast('JSONファイルの解析に失敗しました。ファイル形式を確認してください。', 'error');
            return;
          }

          const validation = Logic.validateImportData(parsed);
          if (!validation.ok) {
            Render.showToast(`インポート中止：${validation.error}`, 'error');
            return;
          }

          const options = {
            restoreActive: document.getElementById('import-restore-active').checked,
            restoreHistories: document.getElementById('import-restore-histories').checked
          };

          const { addedMat, overwrittenMat } = Logic.mergeImportedData(parsed, options);
          fileInput.value = '';
          this.commitAndRender();
          Render.showToast(
            `インポート完了：新規 ${addedMat} 件追加 / 既存 ${overwrittenMat} 件上書きしました。`
          );
        };
        reader.onerror = () => {
          Render.showToast('ファイルの読み込みに失敗しました。', 'error');
        };
        reader.readAsText(file, 'UTF-8');
      });

      // 14. 右ペイン（使用素材リスト）内のイベント
      document.getElementById('active-list').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const item = btn.closest('.active-item[data-id]');
        if (!item) return;

        const materialId = item.dataset.id;
        const action = btn.dataset.action;

        if (action === 'active-remove') {
          State.data.activeMaterialIds = State.data.activeMaterialIds.filter((id) => id !== materialId);
          this.commitAndRender();
          Render.showToast(`「${materialId}」を使用素材リストから削除しました。`);
        } else if (action === 'active-jump') {
          this.jumpToMaterialFromActiveList(materialId);
        }
      });

      document.getElementById('btn-clear-active-list').addEventListener('click', () => {
        if (State.data.activeMaterialIds.length === 0) return;
        const ok = confirm(`使用素材リストの ${State.data.activeMaterialIds.length} 件をすべてクリアしますか？`);
        if (!ok) return;
        State.data.activeMaterialIds = [];
        this.commitAndRender();
        Render.showToast('使用素材リストをクリアしました。');
      });

      // 15. IDコピーボタン（コピーポリシー適用＋履歴自動記録）
      document.getElementById('btn-copy-ids').addEventListener('click', async () => {
        const outputEl = document.getElementById('output-ids');
        const targetIds = Logic.getOutputTargetIds();
        const text = targetIds.join(' ');

        if (!text) {
          Render.showToast('コピー対象のIDがありません。', 'warn');
          return;
        }

        const unavailableInActive = State.data.activeMaterialIds.filter((id) => {
          const m = Logic.findMaterialById(id);
          return m && m.status === 'unavailable';
        }).length;

        const result = await Logic.copyTextWithFallback(text, outputEl);

        if (result === 'manual') {
          Render.showToast('自動コピーに失敗しました。選択中のテキストを Ctrl+C でコピーしてください。', 'warn');
          return;
        }

        Logic.recordHistory(targetIds);
        this.commitAndRender();

        if (State.data.settings.unavailableCopyPolicy === 'exclude' && unavailableInActive > 0) {
          Render.showToast(
            `IDをコピーしました（${targetIds.length}件 / 公開終了 ${unavailableInActive} 件は自動除外）`
          );
        } else if (unavailableInActive > 0) {
          Render.showToast(
            `IDをコピーしました（※公開終了素材が ${unavailableInActive} 件含まれています）`,
            'warn'
          );
        } else {
          Render.showToast(`IDをコピーしました（${targetIds.length}件）`);
        }
      });
    },

    saveInlineEdit(tr, materialId, includeExtendedFields) {
      const material = Logic.findMaterialById(materialId);
      if (!material) return;

      const title = tr.querySelector('[data-field="title"]').value.trim();
      if (!title) {
        Render.showToast('タイトルは必須です。', 'warn');
        tr.querySelector('[data-field="title"]').focus();
        return;
      }

      material.title = title;
      material.author = tr.querySelector('[data-field="author"]').value.trim();
      material.category = tr.querySelector('[data-field="category"]').value;
      material.tags = Logic.parseTags(tr.querySelector('[data-field="tags"]').value);
      material.memo = tr.querySelector('[data-field="memo"]').value.trim();

      if (includeExtendedFields) {
        material.usageScope = tr.querySelector('[data-field="usageScope"]').value;
        material.commercialUse = tr.querySelector('[data-field="commercialUse"]').value;
      }

      State.ui.editingMaterialId = null;
      State.ui.editingContext = null;
      this.commitAndRender();
      Render.showToast(`素材「${materialId}」を更新しました。`);
    },

    applyIdsToActiveList(ids, label) {
      const { addedCount, unavailableCount } = Logic.bulkAddToActiveList(ids);
      this.commitAndRender();

      if (addedCount === 0) {
        Render.showToast(`${label}の素材はすべて使用素材リストに追加済みです。`);
      } else if (unavailableCount > 0) {
        Render.showToast(
          `${label}から ${addedCount} 件を追加しました（※公開終了素材が ${unavailableCount} 件含まれています）`,
          'warn'
        );
      } else {
        Render.showToast(`${label}から ${addedCount} 件を使用素材リストへ追加しました。`);
      }
    },

    addToActiveList(materialId) {
      const material = Logic.findMaterialById(materialId);
      if (!material) return;

      if (State.data.activeMaterialIds.includes(materialId)) {
        Render.showToast(`「${materialId}」は既に使用素材リストに追加されています。`);
        return;
      }

      State.data.activeMaterialIds.push(materialId);
      this.commitAndRender();

      if (material.status === 'unavailable') {
        Render.showToast(`警告：公開終了素材「${materialId}」を使用素材リストへ追加しました。`, 'warn');
      } else {
        Render.showToast(`「${materialId}」を使用素材リストへ追加しました。`);
      }
    },

    toggleMaterialStatus(materialId) {
      const material = Logic.findMaterialById(materialId);
      if (!material) return;

      const nextStatus = material.status === 'unavailable' ? 'active' : 'unavailable';
      material.status = nextStatus;
      this.commitAndRender();
      Render.showToast(
        nextStatus === 'unavailable'
          ? `「${materialId}」を公開終了にしました。`
          : `「${materialId}」を公開状態に戻しました。`
      );
    },

    deleteMaterial(materialId) {
      const material = Logic.findMaterialById(materialId);
      if (!material) return;

      const ok = confirm(`素材「${material.id}：${material.title}」を削除しますか？\n※使用素材リストやプリセットからも自動的に除外されます。`);
      if (!ok) return;

      Logic.removeMaterialWithIntegrity(materialId);
      this.commitAndRender();
      Render.showToast(`素材「${materialId}」を削除しました。`);
    },

    jumpToMaterialFromActiveList(materialId) {
      const material = Logic.findMaterialById(materialId);
      if (!material) return;

      if (State.ui.currentView !== 'materials') {
        if (!this.confirmDiscardEditingIfNeeded()) return;
        State.ui.currentView = 'materials';
        Render.all();
      }

      const row = document.querySelector(`#material-table-body tr[data-id="${CSS.escape(materialId)}"]`);
      if (!row) {
        Render.showToast(
          `素材「${materialId}」は現在の検索・絞り込み条件により非表示になっています。`,
          'warn'
        );
        return;
      }

      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.remove('row-highlight');
      void row.offsetWidth;
      row.classList.add('row-highlight');
      row.addEventListener('animationend', () => {
        row.classList.remove('row-highlight');
      }, { once: true });
    }
  };

  /* ==========================================================================
     初期化エントリーポイント
     ========================================================================== */
  function init() {
    State.data = Storage.load();
    State.ui.hideUnavailable = Boolean(State.data.settings.hideUnavailableByDefault);
    if (State.data.settings.defaultRegisterCollapsed) {
      document.getElementById('register-details').removeAttribute('open');
    }

    Events.bindAll();
    Render.all();
    Render.syncFilterInputs();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
