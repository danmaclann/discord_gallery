// ==UserScript==
// @name         Discord Media Gallery Viewer (API Deep Scan)
// @namespace    https://github.com/danmaclann
// @version      1.00
// @license      MIT
// @description  Intercepts auth token to allow deep-scanning channel history. Fixed tile dimensions.
// @author       danmaclann
// @match        *://*.discord.com/app
// @match        *://*.discord.com/channels/*
// @grant        GM_addStyle
// @run-at       document-start
// ==/UserScript==

(function() {
    'use strict';

    // --- 1. TOKEN STEALER (Must run early) ---
    let dAuthToken = "";
    
    const origFetch = window.fetch;
    window.fetch = async function(...args) {
        if (args[1] && args[1].headers) {
            const auth = args[1].headers.Authorization || args[1].headers.authorization;
            if (auth) dAuthToken = auth;
        }
        return origFetch.apply(this, args);
    };

    const origSetHeader = window.XMLHttpRequest.prototype.setRequestHeader;
    window.XMLHttpRequest.prototype.setRequestHeader = function(header, value) {
        if (header.toLowerCase() === 'authorization') dAuthToken = value;
        return origSetHeader.apply(this, arguments);
    };

    // --- 2. CSS INJECTION ---
    GM_addStyle(`
        #dg-overlay {
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: #2b2d31; z-index: 9999999; display: none; flex-direction: column;
            font-family: "gg sans", "Noto Sans", "Helvetica Neue", Helvetica, Arial, sans-serif;
        }
        #dg-header {
            height: 60px; background: #1e1f22; display: flex; align-items: center; justify-content: space-between;
            padding: 0 20px; box-shadow: 0 2px 5px rgba(0,0,0,0.2);
        }
        #dg-title { color: #f2f3f5; font-size: 16px; font-weight: 600; display: flex; align-items: center; gap: 15px; }
        .dg-btn {
            color: white; border: none; padding: 8px 16px; border-radius: 4px;
            cursor: pointer; font-weight: bold; transition: background 0.2s;
        }
        #dg-scan-btn { background: #5865F2; }
        #dg-scan-btn:hover { background: #4752C4; }
        #dg-scan-btn:disabled { background: #4f545c; cursor: not-allowed; }
        #dg-close-btn { background: #da373c; }
        #dg-close-btn:hover { background: #a1282c; }
        
        #dg-grid {
            flex: 1; padding: 20px; overflow-y: auto; display: grid;
            /* Changed from minmax to a strict 220px to prevent stretching */
            grid-template-columns: repeat(auto-fill, 220px); 
            gap: 15px; align-content: start; justify-content: center;
        }
        .dg-tile {
            width: 220px; height: 220px; background: #111214; border-radius: 8px;
            overflow: hidden; cursor: pointer; transition: transform 0.2s, box-shadow 0.2s;
            position: relative; display: flex; align-items: center; justify-content: center;
        }
        .dg-tile:hover { transform: scale(1.05); box-shadow: 0 8px 15px rgba(0,0,0,0.5); z-index: 10;}
        .dg-tile img, .dg-tile video { width: 100%; height: 100%; object-fit: cover; }
        .dg-video-icon {
            position: absolute; top: 10px; right: 10px; background: rgba(0,0,0,0.7);
            color: white; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; pointer-events: none;
        }

        #dg-lightbox {
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: rgba(0,0,0,0.9); z-index: 10000000; display: none; align-items: center; justify-content: center;
        }
        #dg-lightbox-content { max-width: 90vw; max-height: 90vh; display: flex; justify-content: center; }
        #dg-lightbox-content img, #dg-lightbox-content video { max-width: 100%; max-height: 90vh; border-radius: 4px; object-fit: contain; }
        
        .dg-nav-btn {
            position: absolute; top: 50%; transform: translateY(-50%);
            background: rgba(0,0,0,0.5); color: white; border: none; font-size: 30px;
            padding: 20px; cursor: pointer; border-radius: 8px; transition: background 0.2s; z-index: 10000001;
        }
        .dg-nav-btn:hover { background: rgba(0,0,0,0.8); }
        #dg-prev { left: 20px; }
        #dg-next { right: 20px; }
        #dg-lightbox-close {
            position: absolute; top: 20px; right: 20px; background: rgba(0,0,0,0.5);
            color: white; border: none; font-size: 20px; padding: 10px 15px; cursor: pointer; border-radius: 8px; z-index: 10000001;
        }
    `);

    // GLOBAL VAULT
    const globalMediaVault = {};
    let currentIndex = 0;
    let isScanning = false;

    // --- HELPER: GENERATE VIDEO THUMBNAILS ---
    function formatThumbnail(url, type) {
        if (!url) return '';
        if (type === 'video') {
            let thumb = url.replace('cdn.discordapp.com', 'media.discordapp.net');
            if (!thumb.includes('format=')) {
                thumb += (thumb.includes('?') ? '&' : '?') + 'format=webp';
            }
            return thumb;
        }
        return url;
    }

    // --- 3. BACKGROUND API SCRAPER ---
    async function startDeepScan() {
        if (!dAuthToken) {
            alert("No auth token found! Please click on a different channel and then back to this one to register your token.");
            return;
        }
        
        const pathParts = window.location.pathname.split('/');
        const channelId = pathParts[pathParts.length - 1];
        if (!channelId) return;

        isScanning = true;
        const btn = document.getElementById('dg-scan-btn');
        btn.disabled = true;
        
        if (!globalMediaVault[channelId]) globalMediaVault[channelId] = [];
        const vault = globalMediaVault[channelId];

        let beforeId = null;
        let keepScanning = true;

        console.log(`[Gallery] Starting Deep Scan for channel ${channelId}`);

        while (keepScanning && isScanning) {
            try {
                let url = `https://discord.com/api/v9/channels/${channelId}/messages?limit=100`;
                if (beforeId) url += `&before=${beforeId}`;

                btn.innerText = `Scanning... (${vault.length} items found)`;

                const res = await origFetch(url, { headers: { 'Authorization': dAuthToken } });
                if (!res.ok) throw new Error(`API Error: ${res.status}`);
                
                const messages = await res.json();
                if (messages.length === 0) {
                    keepScanning = false;
                    break;
                }

                messages.forEach(msg => {
                    if (msg.attachments && msg.attachments.length > 0) {
                        msg.attachments.forEach(att => {
                            if (!att.content_type) return;
                            const isVideo = att.content_type.startsWith('video/');
                            const isImage = att.content_type.startsWith('image/');
                            
                            if (isVideo || isImage) {
                                const type = isVideo ? 'video' : 'image';
                                const thumb = formatThumbnail(att.proxy_url || att.url, type);
                                addToVault(channelId, att.url, thumb, type);
                            }
                        });
                    }
                    if (msg.embeds && msg.embeds.length > 0) {
                        msg.embeds.forEach(emb => {
                            if (emb.type === 'image' && emb.image) {
                                addToVault(channelId, emb.url || emb.image.url, emb.image.proxy_url || emb.image.url, 'image');
                            } else if ((emb.type === 'video' || emb.type === 'gifv') && emb.video) {
                                let thumb = emb.thumbnail?.proxy_url || emb.thumbnail?.url;
                                if (!thumb) thumb = formatThumbnail(emb.video.proxy_url || emb.video.url, 'video');
                                addToVault(channelId, emb.video.url, thumb, 'video');
                            }
                        });
                    }
                    beforeId = msg.id; 
                });

                renderGrid(); 
                
                // Sleep for 1.5 seconds to mimic human scrolling and avoid rate limits
                await new Promise(r => setTimeout(r, 1500));

            } catch (err) {
                console.error("[Gallery] Deep Scan interrupted:", err);
                keepScanning = false;
            }
        }

        isScanning = false;
        btn.innerText = `Scan Complete (${vault.length} items)`;
    }

    function addToVault(channelId, src, thumb, type) {
        if (!globalMediaVault[channelId].some(item => item.src === src)) {
            globalMediaVault[channelId].push({ src, thumb, type });
        }
    }

    // --- 4. PASSIVE DOM SCRAPER (For live incoming messages) ---
    function passiveScrape() {
        const pathParts = window.location.pathname.split('/');
        const channelId = pathParts[pathParts.length - 1];
        if (!channelId || !window.location.pathname.startsWith('/channels/')) return;

        if (!globalMediaVault[channelId]) globalMediaVault[channelId] = [];
        
        const rawMedia = document.querySelectorAll(`main[class*="chatContent_"] a[data-role="img"], main[class*="chatContent_"] a[class*="originalLink_"], main[class*="chatContent_"] video`);
        
        rawMedia.forEach(media => {
            let src = '', thumb = '', type = 'image';
            if (media.tagName === 'A') {
                src = media.href; thumb = media.getAttribute('data-safe-src') || media.href; 
                if (src.split('?')[0].match(/\.(mp4|webm|mov)$/i)) {
                    type = 'video';
                    thumb = formatThumbnail(thumb, type);
                }
            } else if (media.tagName === 'VIDEO') {
                src = media.src || (media.querySelector('source')?.src || '');
                thumb = media.getAttribute('poster') || formatThumbnail(src, 'video');
                type = 'video';
            }
            if (src) addToVault(channelId, src, thumb, type);
        });
    }

    // --- 5. UI & RENDER LOGIC ---
    function buildGalleryDOM() {
        if (document.getElementById('dg-overlay')) return;
        const overlay = document.createElement('div');
        overlay.id = 'dg-overlay';
        overlay.innerHTML = `
            <div id="dg-header">
                <div id="dg-title">
                    Channel Media Gallery 
                    <button id="dg-scan-btn" class="dg-btn">🔍 Run Deep Scan (Get All History)</button>
                </div>
                <button id="dg-close-btn" class="dg-btn">Close</button>
            </div>
            <div id="dg-grid"></div>
        `;
        document.body.appendChild(overlay);

        const lightbox = document.createElement('div');
        lightbox.id = 'dg-lightbox';
        lightbox.innerHTML = `
            <button id="dg-lightbox-close">✖ Close</button>
            <button id="dg-prev" class="dg-nav-btn">◀</button>
            <div id="dg-lightbox-content"></div>
            <button id="dg-next" class="dg-nav-btn">▶</button>
        `;
        document.body.appendChild(lightbox);

        document.getElementById('dg-close-btn').onclick = () => overlay.style.display = 'none';
        document.getElementById('dg-scan-btn').onclick = startDeepScan;
        document.getElementById('dg-lightbox-close').onclick = () => { lightbox.style.display = 'none'; document.getElementById('dg-lightbox-content').innerHTML = ''; };
        document.getElementById('dg-prev').onclick = () => showLightbox(currentIndex - 1);
        document.getElementById('dg-next').onclick = () => showLightbox(currentIndex + 1);
        
        document.addEventListener('keydown', (e) => {
            if (lightbox.style.display === 'flex') {
                if (e.key === 'ArrowLeft') showLightbox(currentIndex - 1);
                if (e.key === 'ArrowRight') showLightbox(currentIndex + 1);
                if (e.key === 'Escape') { lightbox.style.display = 'none'; document.getElementById('dg-lightbox-content').innerHTML = ''; }
            } else if (overlay.style.display === 'flex' && e.key === 'Escape') overlay.style.display = 'none';
        });
    }

    function renderGrid() {
        const pathParts = window.location.pathname.split('/');
        const channelId = pathParts[pathParts.length - 1];
        const vault = globalMediaVault[channelId] || [];

        const grid = document.getElementById('dg-grid');
        grid.innerHTML = '';

        const titleText = document.getElementById('dg-title').firstChild;
        titleText.textContent = `Channel Media Gallery (${vault.length} Items) `;

        vault.forEach((item, index) => {
            const tile = document.createElement('div');
            tile.className = 'dg-tile';
            tile.onclick = () => showLightbox(index, vault);

            if (item.type === 'video') {
                tile.innerHTML = `
                    <img src="${item.thumb}" loading="lazy" onerror="this.style.display='none'" />
                    <div class="dg-video-icon">▶ VIDEO</div>
                `;
            } else {
                tile.innerHTML = `<img src="${item.thumb}" loading="lazy" />`;
            }
            grid.appendChild(tile);
        });
    }

    function openGallery() {
        buildGalleryDOM();
        passiveScrape(); // Force one scrape of current DOM before opening
        
        const btn = document.getElementById('dg-scan-btn');
        if (!isScanning) {
            btn.innerText = "🔍 Run Deep Scan (Get All History)";
            btn.disabled = false;
        }

        renderGrid();
        document.getElementById('dg-overlay').style.display = 'flex';
    }

    function showLightbox(index, vault) {
        if (!vault || vault.length === 0) return;
        if (index < 0) index = vault.length - 1;
        if (index >= vault.length) index = 0;
        
        currentIndex = index;
        const item = vault[index];
        const content = document.getElementById('dg-lightbox-content');
        
        if (item.type === 'video') content.innerHTML = `<video src="${item.src}" controls autoplay loop></video>`;
        else content.innerHTML = `<img src="${item.src}" />`;
        
        document.getElementById('dg-lightbox').style.display = 'flex';
    }

    // --- 6. INJECT ICON ---
    function injectToolbarIcon() {
        const searchBox = document.querySelector('div[class*="search_"]');
        const toolbar = searchBox?.parentElement;
        
        if (toolbar && searchBox && !document.getElementById('discord-gallery-btn')) {
            const galleryBtn = document.createElement('div');
            galleryBtn.id = 'discord-gallery-btn';
            galleryBtn.className = searchBox.previousElementSibling ? searchBox.previousElementSibling.className : 'iconWrapper_d98031 clickable_d98031';
            galleryBtn.setAttribute('role', 'button');
            galleryBtn.setAttribute('aria-label', 'Gallery');
            galleryBtn.tabIndex = 0;
            galleryBtn.innerHTML = `<svg class="icon__9293f" width="24" height="24" fill="none" viewBox="0 0 24 24"><path fill="currentColor" d="M2 5.5A2.5 2.5 0 0 1 4.5 3h15A2.5 2.5 0 0 1 22 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18.5v-13ZM6 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-1.5 9.5v2c0 .28.22.5.5.5h14a.5.5 0 0 0 .5-.5v-4.64l-4.22-3.8a1 1 0 0 0-1.35 0l-3.35 3.02L8.2 11.2a1 1 0 0 0-1.37.04L4.5 16.5Z"></path></svg>`;
            galleryBtn.onclick = openGallery;
            toolbar.insertBefore(galleryBtn, searchBox);
        }
    }

    window.addEventListener('DOMContentLoaded', () => {
        setInterval(injectToolbarIcon, 2000);
        setInterval(passiveScrape, 1500); 
    });

})();
