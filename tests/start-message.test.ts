import {expect,it} from 'vitest';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Site} from '@weava/core';
import {writeLauncher} from '../packages/manager/src/operations.ts';
import {startMessage} from '../packages/manager/src/start-message.ts';
it('gives every new Windows site immediate progress and reports its actual port and configured admin URL',()=>{
 const root=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','start-message-'+randomUUID()),site=new Site(root),home=join(root,'runtime with spaces');mkdirSync(home,{recursive:true});
 try{const row=site.settings();site.saveSettings({...row.value,name:'Independent Resource Library'},row.revision);site.store.setState('owner-admin-path','/editor/');writeLauncher(home,root);const batch=readFileSync(join(root,'start.bat'),'utf8');expect(batch.indexOf('echo 正在启动')).toBeLessThan(batch.indexOf('call "'));expect(batch).toContain('--human --site "%~dp0." site start');expect(batch).toContain('exit /b %weavaExit%');const message=startMessage(root,'new-library',4387);expect(message).toContain('Independent Resource Library 已启动');expect(message).toContain('网站：http://127.0.0.1:4387/');expect(message).toContain('后台：http://127.0.0.1:4387/editor/');expect(message).not.toContain('/editor//');}finally{site.close();}
});
