// ==UserScript==
// @name         Halope Karte Drive Helper
// @namespace    https://github.com/YOUR_USERNAME/halope-helper
// @version      0.1.0
// @description  カルテシステム(halope)と連動して、初診/再診の判定からGoogleドライブのフォルダ作成までを自動化
// @author       k
// @match        https://hospital.halope.jp/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=halope.jp
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/YOUR_USERNAME/halope-helper/main/halope_drive_helper.user.js
// @downloadURL  https://raw.githubusercontent.com/YOUR_USERNAME/halope-helper/main/halope_drive_helper.user.js
// ==/UserScript==

/* eslint-disable no-undef */
(function () {
  'use strict';

  // =========================================================
  // 設定 (Tampermonkey のメニューからも変更できます)
  // =========================================================
  function getGasUrl() {
    return GM_getValue('GAS_URL', '');
  }

  GM_registerMenuCommand('GAS URL を設定 / 変更', () => {
    const cur = GM_getValue('GAS_URL', '');
    const v = prompt(
      'Google Apps Script のウェブアプリ URL を入力してください\n' +
      '(https://script.google.com/macros/s/XXXXX/exec)',
      cur
    );
    if (v !== null && v.trim() !== '') {
      GM_setValue('GAS_URL', v.trim());
      alert('保存しました。ページをリロードしてください。');
    }
  });

  // =========================================================
  // ユーティリティ
  // =========================================================
  const pad2 = (n) => String(n).padStart(2, '0');

  function today() {
    const d = new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  }

  function showToast(msg, isError = false) {
    const toast = document.createElement('div');
    toast.textContent = msg;
    toast.style.cssText = `
      position: fixed; top: 20px; right: 20px; z-index: 2147483647;
      background: ${isError ? '#e53935' : '#43a047'};
      color: white; padding: 12px 18px; border-radius: 8px;
      font-size: 14px; box-shadow: 0 4px 12px rgba(0,0,0,0.25);
      max-width: 360px; word-break: break-all; font-family: sans-serif;
    `;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 6000);
  }

  function notify(msg, isError = false) {
    try { GM_notification({ title: 'Halope Helper', text: msg, timeout: 5000 }); } catch (_) {}
    console[isError ? 'error' : 'log']('[Halope]', msg);
    showToast(msg, isError);
  }

  function waitForElement(selector, timeout = 8000) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(selector);
      if (existing) return resolve(existing);
      const obs = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (el) {
          obs.disconnect();
          resolve(el);
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        obs.disconnect();
        const el = document.querySelector(selector);
        el ? resolve(el) : reject(new Error('timeout: ' + selector));
      }, timeout);
    });
  }

  function createDriveFolder(folderName) {
    return new Promise((resolve, reject) => {
      const gasUrl = getGasUrl();
      if (!gasUrl) {
        reject(new Error('GAS URL が未設定です。Tampermonkey のメニューから「GAS URL を設定」を実行してください。'));
        return;
      }
      GM_xmlhttpRequest({
        method: 'POST',
        url: gasUrl,
        data: JSON.stringify({ folderName }),
        headers: { 'Content-Type': 'application/json' },
        onload: (res) => {
          try {
            const data = JSON.parse(res.responseText);
            if (data.success) {
              resolve(data);
            } else {
              reject(new Error(data.error || 'GAS error'));
            }
          } catch (e) {
            reject(new Error('レスポンス解析失敗: ' + res.responseText?.slice(0, 120)));
          }
        },
        onerror: (err) => reject(new Error('通信エラー: ' + (err.error || 'unknown')))
      });
    });
  }

  // =========================================================
  // フローティングボタンとモーダル
  // =========================================================
  function installFloatingButton() {
    if (document.getElementById('halope-helper-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'halope-helper-btn';
    btn.type = 'button';
    btn.textContent = '📁 カルテフォルダ';
    btn.title = 'Googleドライブにカルテフォルダを作成';
    btn.style.cssText = `
      position: fixed; bottom: 20px; right: 20px; z-index: 2147483646;
      padding: 10px 16px; background: #1976d2; color: white; border: none;
      border-radius: 24px; font-size: 14px; cursor: pointer; font-family: sans-serif;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    `;
    btn.addEventListener('click', showModePicker);
    document.body.appendChild(btn);
  }

  function showModePicker() {
    document.getElementById('halope-helper-modal')?.remove();

    const modal = document.createElement('div');
    modal.id = 'halope-helper-modal';
    modal.style.cssText = `
      position: fixed; top:0; left:0; right:0; bottom:0; z-index: 2147483647;
      background: rgba(0,0,0,0.45); display:flex; align-items:center; justify-content:center;
      font-family: sans-serif;
    `;
    modal.innerHTML = `
      <div style="background:white; padding:28px 32px; border-radius:12px; min-width:300px; text-align:center; box-shadow: 0 8px 32px rgba(0,0,0,0.35);">
        <div style="font-size:18px; margin-bottom:20px; font-weight:bold; color:#333;">初診 / 再診 を選択</div>
        <div style="display:flex; gap:12px; justify-content:center;">
          <button id="halope-shoshin" type="button" style="padding:12px 24px; background:#43a047; color:white; border:none; border-radius:6px; font-size:16px; cursor:pointer; min-width:90px;">初診</button>
          <button id="halope-saishin" type="button" style="padding:12px 24px; background:#fb8c00; color:white; border:none; border-radius:6px; font-size:16px; cursor:pointer; min-width:90px;">再診</button>
        </div>
        <button id="halope-cancel" type="button" style="margin-top:20px; background:none; border:none; color:#888; cursor:pointer; font-size:13px;">キャンセル</button>
      </div>
    `;
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
    document.body.appendChild(modal);

    modal.querySelector('#halope-shoshin').onclick = () => {
      modal.remove();
      sessionStorage.setItem('halope_mode', 'shoshin');
      location.href = 'https://hospital.halope.jp/karte/add/?type=owner';
    };
    modal.querySelector('#halope-saishin').onclick = () => {
      modal.remove();
      sessionStorage.setItem('halope_mode', 'saishin');
      location.href = 'https://hospital.halope.jp/search_karte/detail';
    };
    modal.querySelector('#halope-cancel').onclick = () => modal.remove();
  }

  // =========================================================
  // 初診: /karte/add/?type=owner で input の value からフォルダを作成
  // =========================================================
  async function handleShoshinPage() {
    if (sessionStorage.getItem('halope_mode') !== 'shoshin') return;

    try {
      const input = await waitForElement('input[name="data[KartePetOwner][karte_pet_owner_number]"]', 8000);
      const num = (input.value || '').trim();
      if (!num) {
        notify('飼い主番号(owner_number)の取得に失敗しました', true);
        return;
      }
      const folderName = `${num}_${today()}`;
      notify(`フォルダ作成中: ${folderName}`);
      const res = await createDriveFolder(folderName);
      notify(`${res.reused ? '既存フォルダを使用: ' : '作成完了: '}${res.folderName}`);
      sessionStorage.removeItem('halope_mode');
    } catch (err) {
      notify('初診処理エラー: ' + err.message, true);
    }
  }

  // =========================================================
  // 再診: /search_karte/detail で受付ボタンに連動
  // =========================================================
  function handleSaishinPage() {
    if (sessionStorage.getItem('halope_mode') !== 'saishin') return;

    notify('再診モード: 受付ボタンを押すとフォルダが作成されます');

    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('.button_acceptance');
      if (!btn) return;

      // 同じ行 (tr / li / div.row 等) の中にある karte_pet_number を取得
      const row =
        btn.closest('tr') ||
        btn.closest('li') ||
        btn.closest('.row') ||
        btn.closest('[class*="row"]') ||
        btn.closest('.karte-row') ||
        btn.parentElement?.parentElement;

      const span = (row || document).querySelector('.karte_pet_number');
      if (!span) {
        notify('カルテ番号 (.karte_pet_number) が見つかりません', true);
        return;
      }

      // "10336\n      -01" のようなテキストを "10336-01" に整形
      const karteNumber = span.innerText.replace(/\s+/g, '');
      if (!karteNumber) {
        notify('カルテ番号が空です', true);
        return;
      }

      // カルテ番号入力フォームに値を入れる (推測セレクタを複数試行)
      const possibleSelectors = [
        'input[name*="karte_pet_number" i]',
        'input[name*="karte_number" i]',
        'input[id*="KartePetNumber" i]',
        'input[id*="karte_number" i]',
        'input[placeholder*="カルテ" i]'
      ];
      let filled = false;
      for (const sel of possibleSelectors) {
        const f = document.querySelector(sel);
        if (f && f.tagName === 'INPUT') {
          f.value = karteNumber;
          f.dispatchEvent(new Event('input', { bubbles: true }));
          f.dispatchEvent(new Event('change', { bubbles: true }));
          filled = true;
          console.log('[Halope] input filled:', sel);
          break;
        }
      }
      if (!filled) {
        console.warn('[Halope] カルテ番号入力フォームが見つかりませんでした。セレクタを追加してください。');
      }

      // フォルダ作成
      const folderName = `${karteNumber}_${today()}`;
      notify(`フォルダ作成中: ${folderName}`);
      try {
        const res = await createDriveFolder(folderName);
        notify(`${res.reused ? '既存フォルダを使用: ' : '作成完了: '}${res.folderName}`);
        sessionStorage.removeItem('halope_mode');
      } catch (err) {
        notify('再診処理エラー: ' + err.message, true);
      }
    }, true); // capture phase で先回りして取得
  }

  // =========================================================
  // 初期化
  // =========================================================
  function init() {
    installFloatingButton();
    const path = location.pathname;
    if (path.startsWith('/karte/add')) {
      handleShoshinPage();
    } else if (path.startsWith('/search_karte/detail')) {
      handleSaishinPage();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
