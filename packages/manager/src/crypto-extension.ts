import type {Program} from './state.ts';
import {extensionUpdatePackages,extensionUpdateTargets,refreshExtensions} from './extension-update.ts';
/** Compatibility aliases. New callers use the provider-independent extension update API. */
export const cryptoExtensionFiles=(program:Program)=>extensionUpdatePackages(program,['crypto-blacknico'])[0].files.filter(file=>'source' in file);
export const cryptoExtensionTargets=(program:Program)=>extensionUpdateTargets(program,['crypto-blacknico']);
export const refreshCryptoExtension=(program:Program,root:string)=>refreshExtensions(program,root,['crypto-blacknico']);
