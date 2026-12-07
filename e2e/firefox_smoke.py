"""Install the Firefox release zip temporarily and translate one loopback page."""
import json
import os
import shutil
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from uuid import uuid4
from zipfile import ZipFile

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait


class LocalSite(BaseHTTPRequestHandler):
    translations = 0

    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(b'<!doctype html><p id="article">Local article sample</p>')

    def do_POST(self):
        if self.path.split('?')[0] != '/translate':
            self.send_error(404)
            return
        payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if payload != [{'Text': 'Local article sample'}]:
            self.send_error(400)
            return
        type(self).translations += 1
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'[{"translations":[{"text":"Fixture translation", "to":"en"}]}]')


def main(archive):
    archive = Path(archive).resolve(strict=True)
    with ZipFile(archive) as package:
        manifest = json.loads(package.read('manifest.json'))
    assert manifest['manifest_version'] == 2
    addon_id = manifest['browser_specific_settings']['gecko']['id']
    addon_uuid = str(uuid4())
    options = webdriver.FirefoxOptions()
    options.add_argument('-headless')
    options.set_capability('unhandledPromptBehavior', 'ignore')
    if os.environ.get('FIREFOX_BINARY'):
        options.binary_location = os.environ['FIREFOX_BINARY']
    options.set_preference('extensions.webextensions.uuids', json.dumps({addon_id: addon_uuid}))
    with ThreadingHTTPServer(('127.0.0.1', 0), LocalSite) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        origin = f'http://127.0.0.1:{server.server_port}'
        with webdriver.Firefox(options=options) as driver:
            assert driver.capabilities['browserName'] == 'firefox'
            with tempfile.TemporaryDirectory() as staging:
                xpi = Path(staging) / 'omni-translator.xpi'
                shutil.copyfile(archive, xpi)
                assert driver.install_addon(str(xpi), temporary=True) == addon_id
            wait = WebDriverWait(driver, 20)
            driver.get(f'moz-extension://{addon_uuid}/options.html')
            wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, '[role="status"]')))
            settings_tab = driver.current_window_handle
            driver.switch_to.new_window('tab')
            driver.get(origin + '/article')
            article_tab = driver.current_window_handle
            driver.switch_to.window(settings_tab)
            result = driver.execute_async_script('''
                const [origin, done] = arguments;
                (async () => {
                  await browser.storage.local.set({
                    'llm_translator:providers': [{id:'mock', name:'Smoke', type:'microsoft', model:'',
                      baseUrl:origin+'/translate', apiKeyOrigin:origin, apiKey:'local-fixture'}],
                    'llm_translator:settings': {activeProviderId:'mock', defaultTargetLang:'en', uiLanguage:'zh-CN'}
                  });
                  const [tab] = await browser.tabs.query({url:origin+'/*'});
                  if (!tab) throw new Error('Local article tab missing');
                  const sendWhenActive = ({tabId}) => {
                    if (tabId !== tab.id) return;
                    browser.tabs.onActivated.removeListener(sendWhenActive);
                    browser.tabs.sendMessage(tabId, {type:'fullpage-translate', mode:'replace'});
                  };
                  browser.tabs.onActivated.addListener(sendWhenActive);
                })().then(() => done('ok'), e => done(String(e)));
            ''', origin)
            assert result == 'ok', result
            driver.switch_to.window(article_tab)
            consent = wait.until(EC.alert_is_present())
            assert origin in consent.text
            consent.accept()
            article = driver.find_element(By.ID, 'article')
            wait.until(lambda _: article.text == 'Fixture translation')
            assert LocalSite.translations == 1
            toolbar = driver.find_element(By.CSS_SELECTOR, '[data-llm-translator]').shadow_root
            toolbar.find_element(By.CSS_SELECTOR, 'button[aria-label="恢复原文"]').click()
            wait.until(lambda _: article.text == 'Local article sample')
            print('Firefox', driver.capabilities['browserVersion'], 'installed, translated, restored')


if __name__ == '__main__':
    main(sys.argv[1])
