export interface RemoteMediaOptions {
 headers?:HeadersInit;
 contentType?:RegExp;
 timeoutMs?:number;
 onError?:(error:unknown)=>Response;
}
export type RemoteMediaLoader=(headers:Headers,signal:AbortSignal)=>Promise<Response>;
export type RemoteMediaTransport=(request:Request,load:RemoteMediaLoader,options?:RemoteMediaOptions)=>Promise<Response>;
