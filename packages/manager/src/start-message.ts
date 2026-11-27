import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
export function startMessage(root:string,id:string,port:number,foreground=false){
 const db=new DatabaseSync(join(root,'weava.sqlite'),{readOnly:true});let admin='/admin',name=id;
 try{admin=String(db.prepare("SELECT value FROM state WHERE key='owner-admin-path'").get()?.value??admin);const row=db.prepare("SELECT data FROM records WHERE scope='settings' AND id='site'").get();if(row)name=JSON.parse(String(row.data)).name??name;}finally{db.close();}
 const origin='http://127.0.0.1:'+port;
 return '\n'+name+' 已启动\n\n网站：'+origin+'/\n后台：'+origin+'/'+admin.replace(/^\/+|\/+$/g,'')+'/\n\n'+(foreground?'此窗口正在监看网站。按 Ctrl+C 停止网站。':'网站在后台运行，关闭此窗口后会继续运行。')+'\n';
}
