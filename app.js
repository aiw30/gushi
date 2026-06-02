// ==================== IndexedDB 数据库 ====================
const DB_NAME = 'GushiAudioDB';
const DB_VERSION = 1;

class AudioDatabase {
    constructor() {
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve();
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                if (!db.objectStoreNames.contains('folders')) {
                    const folderStore = db.createObjectStore('folders', { keyPath: 'id', autoIncrement: true });
                    folderStore.add({ id: 0, name: '全部音频', createdAt: Date.now(), isDefault: true });
                }

                if (!db.objectStoreNames.contains('audioFiles')) {
                    db.createObjectStore('audioFiles', { keyPath: 'id', autoIncrement: true });
                }

                if (!db.objectStoreNames.contains('playRecords')) {
                    db.createObjectStore('playRecords', { keyPath: 'audioId' });
                }

                if (!db.objectStoreNames.contains('heardRecords')) {
                    const heardStore = db.createObjectStore('heardRecords', { keyPath: 'id', autoIncrement: true });
                    heardStore.createIndex('audioId', 'audioId', { unique: false });
                    heardStore.createIndex('date', 'date', { unique: false });
                }

                if (!db.objectStoreNames.contains('dailyStats')) {
                    db.createObjectStore('dailyStats', { keyPath: 'date' });
                }

                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
            };
        });
    }

    async getAll(storeName) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async get(storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async put(storeName, data) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.put(data);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async delete(storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.delete(key);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async getByIndex(storeName, indexName, value) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const index = store.index(indexName);
            const request = index.getAll(value);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
}

// ==================== 音频格式 ====================
function formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function formatDate(timestamp) {
    const d = new Date(timestamp);
    return `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
}

// ==================== 应用主类 ====================
class GushiApp {
    constructor() {
        this.db = new AudioDatabase();
        this.audioEl = document.getElementById('audio-element');
        this.currentAudioId = null;
        this.currentFolderId = 0;
        this.isPlaying = false;
        this.timerEndTime = null;
        this.timerInterval = null;
        this.listenedTime = 0; // 本次播放已听时长
        this.folders = [];
        this.audioFiles = [];
        this.playRecords = [];
        this.heardRecords = [];
        this.audioObjectUrls = new Map();

        this.init();
    }

    async init() {
        await this.db.init();
        await this.loadData();
        this.setupEventListeners();
        this.setupAudioEvents();
        this.loadSettings();
        this.renderFolders();
        this.renderAudioList();
    }

    async loadData() {
        this.folders = await this.db.getAll('folders');
        this.audioFiles = await this.db.getAll('audioFiles');
        this.playRecords = await this.db.getAll('playRecords');
    }

    loadSettings() {
        this.db.get('settings', 'volume').then(s => {
            if (s) {
                this.audioEl.volume = s.value;
                document.getElementById('volume').value = s.value;
            }
        });
        this.db.get('settings', 'playbackRate').then(s => {
            if (s) {
                this.audioEl.playbackRate = s.value;
                document.getElementById('playback-rate').value = s.value;
            }
        });
    }

    setupEventListeners() {
        // 导入音频
        document.getElementById('btn-import').addEventListener('click', () => {
            document.getElementById('file-input').click();
        });
        document.getElementById('file-input').addEventListener('change', (e) => this.importAudio(e));

        // 播放控制
        document.getElementById('btn-play').addEventListener('click', () => this.togglePlay());
        document.getElementById('btn-prev').addEventListener('click', () => this.playPrev());
        document.getElementById('btn-next').addEventListener('click', () => this.playNext());

        // 进度条
        const progressBar = document.getElementById('progress-bar');
        progressBar.addEventListener('click', (e) => this.seek(e));

        // 音量和倍速
        document.getElementById('volume').addEventListener('input', (e) => {
            this.audioEl.volume = parseFloat(e.target.value);
            this.db.put('settings', { key: 'volume', value: parseFloat(e.target.value) });
        });
        document.getElementById('playback-rate').addEventListener('change', (e) => {
            this.audioEl.playbackRate = parseFloat(e.target.value);
            this.db.put('settings', { key: 'playbackRate', value: parseFloat(e.target.value) });
        });

        // 定时器
        document.getElementById('timer-select').addEventListener('change', (e) => this.setTimer(parseInt(e.target.value)));
        document.getElementById('btn-cancel-timer').addEventListener('click', () => this.cancelTimer());

        // 新建文件夹
        document.getElementById('btn-new-folder').addEventListener('click', () => this.showFolderModal());
        document.getElementById('btn-cancel-folder').addEventListener('click', () => this.hideFolderModal());
        document.getElementById('btn-confirm-folder').addEventListener('click', () => this.createFolder());
        document.getElementById('folder-name-input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') this.createFolder();
        });

        // 导航
        document.getElementById('nav-heard').addEventListener('click', () => this.showView('heard'));
        document.getElementById('nav-stats').addEventListener('click', () => this.showView('stats'));

        // 页面关闭前暂停并保存进度
        window.addEventListener('beforeunload', () => {
            if (this.isPlaying) {
                this.audioEl.pause();
            }
        });

        // 页面可见性变化时保存进度
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.savePlayProgress();
            }
        });
    }

    setupAudioEvents() {
        const audio = this.audioEl;
        this.lastTimeUpdate = 0;
        this.lastSavedTime = 0;

        audio.addEventListener('timeupdate', () => {
            const current = audio.currentTime;
            const duration = audio.duration || 1;
            const percent = (current / duration) * 100;
            document.getElementById('progress-fill').style.width = percent + '%';
            document.getElementById('progress-handle').style.left = percent + '%';
            document.getElementById('current-time').textContent = formatTime(current);

            // 累计听时长（通过 currentTime 差值计算更准确）
            if (this.isPlaying && this.lastTimeUpdate > 0) {
                const delta = current - this.lastTimeUpdate;
                if (delta > 0 && delta < 2) { // 过滤跳跃
                    this.listenedTime += delta;
                }
            }
            this.lastTimeUpdate = current;

            // 每10秒自动保存进度
            if (this.isPlaying && current - this.lastSavedTime > 10) {
                this.lastSavedTime = current;
                this.savePlayProgress();
            }
        });

        audio.addEventListener('loadedmetadata', async () => {
            document.getElementById('total-time').textContent = formatTime(audio.duration);

            // 保存音频时长到数据库
            if (this.currentAudioId) {
                const audioFile = this.audioFiles.find(a => a.id === this.currentAudioId);
                if (audioFile && !audioFile.duration) {
                    audioFile.duration = audio.duration;
                    await this.db.put('audioFiles', audioFile);
                    this.renderAudioList();
                }
            }
        });

        audio.addEventListener('play', () => {
            this.isPlaying = true;
            this.lastTimeUpdate = this.audioEl.currentTime;
            document.getElementById('btn-play').textContent = '⏸';
        });

        audio.addEventListener('pause', () => {
            this.isPlaying = false;
            document.getElementById('btn-play').textContent = '▶';
            this.savePlayProgress();
        });

        audio.addEventListener('ended', () => {
            this.isPlaying = false;
            document.getElementById('btn-play').textContent = '▶';
            this.onAudioEnded();
        });

        audio.addEventListener('error', () => {
            console.error('Audio error');
        });
    }

    // ==================== 文件夹管理 ====================
    renderFolders() {
        const list = document.getElementById('folder-list');
        list.innerHTML = '';

        this.folders.forEach(folder => {
            const li = document.createElement('li');
            li.className = 'folder-item';
            if (folder.id === this.currentFolderId) li.classList.add('active');
            li.dataset.id = folder.id;

            const folderEmoji = folder.id === 0 ? '🏠' : '📂';
            li.innerHTML = `
                <span class="folder-icon">${folderEmoji}</span>
                <span class="folder-name">${this.escapeHtml(folder.name)}</span>
                ${folder.id !== 0 ? `
                    <div class="folder-actions">
                        <button class="btn-delete-folder" title="删除">✕</button>
                    </div>
                ` : ''}
            `;

            li.addEventListener('click', (e) => {
                if (e.target.closest('.folder-actions')) return;
                this.switchFolder(folder.id);
            });

            const deleteBtn = li.querySelector('.btn-delete-folder');
            if (deleteBtn) {
                deleteBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.deleteFolder(folder.id);
                });
            }

            list.appendChild(li);
        });
    }

    switchFolder(folderId) {
        this.currentFolderId = folderId;
        this.renderFolders();
        const folder = this.folders.find(f => f.id === folderId);
        document.getElementById('page-title').textContent = folder ? folder.name : '全部音频';
        this.showView('audio-list');
        this.renderAudioList();
    }

    showFolderModal() {
        document.getElementById('modal-folder').classList.remove('hidden');
        document.getElementById('folder-name-input').value = '';
        document.getElementById('folder-name-input').focus();
    }

    hideFolderModal() {
        document.getElementById('modal-folder').classList.add('hidden');
    }

    async createFolder() {
        const name = document.getElementById('folder-name-input').value.trim();
        if (!name) return;

        const folder = {
            name,
            createdAt: Date.now(),
            isDefault: false
        };

        await this.db.put('folders', folder);
        this.folders = await this.db.getAll('folders');
        this.renderFolders();
        this.hideFolderModal();
    }

    async deleteFolder(folderId) {
        if (!confirm('确定删除此文件夹？文件夹内的音频文件不会被删除。')) return;

        // 将文件夹内音频移到默认文件夹
        const audiosInFolder = this.audioFiles.filter(a => a.folderId === folderId);
        for (const audio of audiosInFolder) {
            audio.folderId = 0;
            await this.db.put('audioFiles', audio);
        }

        await this.db.delete('folders', folderId);
        this.folders = await this.db.getAll('folders');
        this.audioFiles = await this.db.getAll('audioFiles');

        if (this.currentFolderId === folderId) {
            this.currentFolderId = 0;
        }
        this.renderFolders();
        this.renderAudioList();
    }

    // ==================== 音频导入 ====================
    async importAudio(e) {
        const files = Array.from(e.target.files);
        if (!files.length) return;

        for (const file of files) {
            const arrayBuffer = await file.arrayBuffer();
            const audioData = {
                folderId: this.currentFolderId,
                name: file.name,
                size: file.size,
                data: arrayBuffer,
                createdAt: Date.now()
            };
            await this.db.put('audioFiles', audioData);
        }

        this.audioFiles = await this.db.getAll('audioFiles');
        this.renderAudioList();
        e.target.value = '';
    }

    // ==================== 音频列表渲染 ====================
    renderAudioList() {
        const list = document.getElementById('audio-list');
        const emptyState = document.getElementById('empty-state');

        let filtered = this.currentFolderId === 0
            ? this.audioFiles
            : this.audioFiles.filter(a => a.folderId === this.currentFolderId);

        // 按名称排序
        filtered = filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

        document.getElementById('audio-count').textContent = `${filtered.length} 个音频`;

        if (filtered.length === 0) {
            list.innerHTML = '';
            emptyState.style.display = 'flex';
            return;
        }

        emptyState.style.display = 'none';
        list.innerHTML = '';

        filtered.forEach(audio => {
            const record = this.playRecords.find(r => r.audioId === audio.id);
            const isPlaying = this.currentAudioId === audio.id;
            const progress = record && audio.duration
                ? Math.round((record.lastPosition / audio.duration) * 100)
                : 0;

            const item = document.createElement('div');
            item.className = 'audio-item' + (isPlaying ? ' playing' : '');
            item.innerHTML = `
                <div class="audio-icon">${isPlaying ? '🎧' : '🎵'}</div>
                <div class="audio-info">
                    <div class="audio-name">${this.escapeHtml(audio.name)}</div>
                    <div class="audio-meta">
                        <span>${formatFileSize(audio.size)}</span>
                        ${audio.duration ? `<span>⏱ ${formatTime(audio.duration)}</span>` : ''}
                        ${record ? `<span class="audio-progress-text">▶ 已听 ${progress}%</span>` : ''}
                    </div>
                </div>
                <div class="audio-actions">
                    <button class="btn-delete" title="删除">🗑</button>
                </div>
            `;

            item.addEventListener('click', (e) => {
                if (e.target.closest('.audio-actions')) return;
                this.playAudio(audio.id);
            });

            item.querySelector('.btn-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteAudio(audio.id);
            });

            list.appendChild(item);
        });
    }

    async deleteAudio(audioId) {
        if (!confirm('确定删除此音频？')) return;

        // 停止如果正在播放
        if (this.currentAudioId === audioId) {
            this.audioEl.pause();
            this.audioEl.src = '';
            this.currentAudioId = null;
            document.getElementById('player-title').textContent = '未播放';
            document.getElementById('player-folder').textContent = '';
        }

        // 释放blob URL
        const url = this.audioObjectUrls.get(audioId);
        if (url) {
            URL.revokeObjectURL(url);
            this.audioObjectUrls.delete(audioId);
        }

        await this.db.delete('audioFiles', audioId);
        await this.db.delete('playRecords', audioId);
        const heardList = await this.db.getByIndex('heardRecords', 'audioId', audioId);
        for (const h of heardList) {
            await this.db.delete('heardRecords', h.id);
        }

        this.audioFiles = await this.db.getAll('audioFiles');
        this.playRecords = await this.db.getAll('playRecords');
        this.renderAudioList();
    }

    // ==================== 播放控制 ====================
    async playAudio(audioId) {
        const audio = this.audioFiles.find(a => a.id === audioId);
        if (!audio) return;

        // 保存上一个的进度
        if (this.currentAudioId && this.currentAudioId !== audioId) {
            await this.savePlayProgress();
        }

        this.currentAudioId = audioId;
        this.listenedTime = 0;
        this.lastSavedTime = 0;

        // 创建或复用 blob URL
        let url = this.audioObjectUrls.get(audioId);
        if (!url) {
            const blob = new Blob([audio.data]);
            url = URL.createObjectURL(blob);
            this.audioObjectUrls.set(audioId, url);
        }

        this.audioEl.src = url;
        this.audioEl.load();

        // 恢复播放进度
        const record = this.playRecords.find(r => r.audioId === audioId);
        if (record && record.lastPosition > 0) {
            this.audioEl.currentTime = record.lastPosition;
        }

        await this.audioEl.play();

        // 更新播放器信息
        const folder = this.folders.find(f => f.id === audio.folderId);
        document.getElementById('player-title').textContent = audio.name;
        document.getElementById('player-folder').textContent = folder ? folder.name : '';

        this.renderAudioList();
    }

    togglePlay() {
        if (!this.currentAudioId) {
            // 播放列表第一个
            let filtered = this.currentFolderId === 0
                ? this.audioFiles
                : this.audioFiles.filter(a => a.folderId === this.currentFolderId);
            filtered = filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
            if (filtered.length > 0) {
                this.playAudio(filtered[0].id);
            }
            return;
        }

        if (this.audioEl.paused) {
            this.audioEl.play();
        } else {
            this.audioEl.pause();
        }
    }

    playPrev() {
        let filtered = this.currentFolderId === 0
            ? this.audioFiles
            : this.audioFiles.filter(a => a.folderId === this.currentFolderId);
        filtered = filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

        const idx = filtered.findIndex(a => a.id === this.currentAudioId);
        if (idx > 0) {
            this.playAudio(filtered[idx - 1].id);
        }
    }

    playNext() {
        let filtered = this.currentFolderId === 0
            ? this.audioFiles
            : this.audioFiles.filter(a => a.folderId === this.currentFolderId);
        filtered = filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

        const idx = filtered.findIndex(a => a.id === this.currentAudioId);
        if (idx >= 0 && idx < filtered.length - 1) {
            this.playAudio(filtered[idx + 1].id);
        }
    }

    seek(e) {
        if (!this.audioEl.duration) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const percent = (e.clientX - rect.left) / rect.width;
        this.audioEl.currentTime = percent * this.audioEl.duration;
    }

    async savePlayProgress() {
        if (!this.currentAudioId) return;

        const record = {
            audioId: this.currentAudioId,
            lastPosition: this.audioEl.currentTime,
            totalListenedTime: 0,
            lastPlayedAt: Date.now()
        };

        const existing = this.playRecords.find(r => r.audioId === this.currentAudioId);
        if (existing) {
            record.totalListenedTime = existing.totalListenedTime;
        }

        await this.db.put('playRecords', record);
        this.playRecords = await this.db.getAll('playRecords');
    }

    async onAudioEnded() {
        if (!this.currentAudioId) return;

        const audio = this.audioFiles.find(a => a.id === this.currentAudioId);
        if (!audio) return;

        // 记录已听
        const listenedSeconds = Math.floor(this.listenedTime);
        const heardRecord = {
            audioId: this.currentAudioId,
            audioName: audio.name,
            heardAt: Date.now(),
            date: formatDate(Date.now()),
            listenedDuration: listenedSeconds || Math.floor(audio.duration || 0)
        };
        await this.db.put('heardRecords', heardRecord);

        // 更新日统计
        const today = formatDate(Date.now());
        let dailyStat = await this.db.get('dailyStats', today);
        if (!dailyStat) {
            dailyStat = { date: today, totalSeconds: 0 };
        }
        dailyStat.totalSeconds += listenedSeconds || Math.floor(audio.duration || 0);
        await this.db.put('dailyStats', dailyStat);

        // 保存播放进度（重置到开头）
        const record = {
            audioId: this.currentAudioId,
            lastPosition: 0,
            totalListenedTime: 0,
            lastPlayedAt: Date.now()
        };
        await this.db.put('playRecords', record);
        this.playRecords = await this.db.getAll('playRecords');

        this.listenedTime = 0;

        // 播放下一个
        this.playNext();
    }

    // ==================== 定时器 ====================
    setTimer(minutes) {
        if (minutes <= 0) {
            this.cancelTimer();
            return;
        }

        this.timerEndTime = Date.now() + minutes * 60 * 1000;
        document.getElementById('timer-display').classList.remove('hidden');

        if (this.timerInterval) clearInterval(this.timerInterval);

        this.timerInterval = setInterval(() => {
            const remaining = this.timerEndTime - Date.now();
            if (remaining <= 0) {
                this.audioEl.pause();
                this.cancelTimer();
                return;
            }
            const m = Math.floor(remaining / 60000);
            const s = Math.floor((remaining % 60000) / 1000);
            document.getElementById('timer-remaining').textContent = `定时: ${m}:${s.toString().padStart(2, '0')}`;
        }, 1000);
    }

    cancelTimer() {
        if (this.timerInterval) {
            clearInterval(this.timerInterval);
            this.timerInterval = null;
        }
        this.timerEndTime = null;
        document.getElementById('timer-display').classList.add('hidden');
        document.getElementById('timer-select').value = '0';
    }

    // ==================== 视图切换 ====================
    async showView(viewName) {
        // 隐藏所有视图
        document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
        document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
        document.querySelectorAll('.folder-item').forEach(f => f.classList.remove('active'));

        if (viewName === 'audio-list') {
            document.getElementById('view-audio-list').classList.remove('hidden');
            this.renderAudioList();
        } else if (viewName === 'heard') {
            document.getElementById('view-heard').classList.remove('hidden');
            document.getElementById('nav-heard').classList.add('active');
            document.getElementById('page-title').textContent = '已听列表';
            await this.renderHeardList();
        } else if (viewName === 'stats') {
            document.getElementById('view-stats').classList.remove('hidden');
            document.getElementById('nav-stats').classList.add('active');
            document.getElementById('page-title').textContent = '听时长统计';
            await this.renderStats();
        }
    }

    async renderHeardList() {
        const list = document.getElementById('heard-list');
        const empty = document.getElementById('heard-empty');
        const records = await this.db.getAll('heardRecords');
        const sorted = records.sort((a, b) => b.heardAt - a.heardAt);

        if (sorted.length === 0) {
            list.innerHTML = '';
            empty.style.display = 'flex';
            return;
        }

        empty.style.display = 'none';
        list.innerHTML = '';

        sorted.forEach(record => {
            const item = document.createElement('div');
            item.className = 'heard-item';
            item.innerHTML = `
                <div class="heard-icon">⭐</div>
                <div class="heard-info">
                    <div class="heard-name">${this.escapeHtml(record.audioName)}</div>
                    <div class="heard-meta">
                        <span>📅 ${formatDate(record.heardAt)}</span>
                        <span>⏱ ${formatTime(record.listenedDuration)}</span>
                    </div>
                </div>
            `;
            list.appendChild(item);
        });
    }

    async renderStats() {
        const allStats = await this.db.getAll('dailyStats');
        const heardRecords = await this.db.getAll('heardRecords');

        // 总听时长（分钟）
        const totalSeconds = allStats.reduce((sum, s) => sum + s.totalSeconds, 0);
        document.getElementById('stat-total-time').textContent = Math.round(totalSeconds / 60);

        // 已听故事数
        document.getElementById('stat-total-count').textContent = heardRecords.length;

        // 音频文件总数
        document.getElementById('stat-total-files').textContent = this.audioFiles.length;

        // 最近7天图表
        const chartContainer = document.getElementById('chart-container');
        const days = [];
        const now = new Date();
        for (let i = 6; i >= 0; i--) {
            const d = new Date(now);
            d.setDate(d.getDate() - i);
            days.push(formatDate(d.getTime()));
        }

        const dayStats = [];
        let maxMinutes = 1;
        for (const day of days) {
            const stat = allStats.find(s => s.date === day);
            const minutes = stat ? Math.round(stat.totalSeconds / 60) : 0;
            dayStats.push({ day, minutes });
            if (minutes > maxMinutes) maxMinutes = minutes;
        }

        chartContainer.innerHTML = '';
        dayStats.forEach(({ day, minutes }) => {
            const height = maxMinutes > 0 ? (minutes / maxMinutes) * 100 : 0;
            const wrapper = document.createElement('div');
            wrapper.className = 'chart-bar-wrapper';
            wrapper.innerHTML = `
                <div class="chart-value">${minutes}m</div>
                <div class="chart-bar" style="height: ${Math.max(height, 4)}%"></div>
                <div class="chart-label">${day.slice(5)}</div>
            `;
            chartContainer.appendChild(wrapper);
        });
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// 启动应用
document.addEventListener('DOMContentLoaded', () => {
    new GushiApp();
});
