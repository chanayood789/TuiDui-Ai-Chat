import { loadConfig } from "@/src/config";
import { isValidPrivateObjectKey,readPrivateFile,verifyPrivateFileSignature } from "@/src/files/store";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request,context:{params:Promise<{path:string[]}>}):Promise<Response>{
 const {path}=await context.params;const key=path.join("/");
 if(!isValidPrivateObjectKey(key))return Response.json({ok:false,error:"Not found"},{status:404});
 const url=new URL(request.url);const config=loadConfig();
 if(!verifyPrivateFileSignature(config,key,url.searchParams.get("expires"),url.searchParams.get("sig")))return Response.json({ok:false,error:"Link expired or invalid"},{status:403});
 if(!(config.r2AccountId&&config.r2AccessKeyId&&config.r2SecretAccessKey&&config.r2BucketName))return Response.json({ok:false,error:"File storage is not configured"},{status:503});
 const upstream=await readPrivateFile(config,key);
 if(!upstream.ok||!upstream.body)return Response.json({ok:false,error:upstream.status===404?"Not found":"File unavailable"},{status:upstream.status===404?404:502});
 const headers=new Headers();headers.set("Content-Type",upstream.headers.get("content-type")||"application/octet-stream");headers.set("Content-Disposition","inline");headers.set("Cache-Control","private, no-store, max-age=0");headers.set("X-Content-Type-Options","nosniff");
 const length=upstream.headers.get("content-length");if(length)headers.set("Content-Length",length);
 return new Response(upstream.body,{status:200,headers});
}
