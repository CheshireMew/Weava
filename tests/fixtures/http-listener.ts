import type {Server} from 'node:http';
import {randomInt} from 'node:crypto';

/** Windows may allocate low ephemeral ports that fetch refuses to connect to. */
export async function listenHttp(server:Server){
  for(let attempt=0;attempt<20;attempt++){
    try{
      await new Promise<void>((resolve,reject)=>{
        const failed=(error:Error)=>reject(error);
        server.once('error',failed);
        server.listen(randomInt(20000,60000),'127.0.0.1',()=>{server.off('error',failed);resolve();});
      });
      return;
    }catch(error:any){if(!['EADDRINUSE','EACCES'].includes(error.code)||attempt===19)throw error;}
  }
}
