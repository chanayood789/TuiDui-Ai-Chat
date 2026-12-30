export type AiProviderName = "gemini" | "openai" | "openrouter";
export type CompatibleAiProvider = "openai" | "openrouter" | "groq" | "typhoon";
export const DEFAULT_FAST_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_SMART_MODEL = "gemini-4-hydrogen";
export const DEFAULT_FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-4-hydrogen"];
export interface AppConfig {
 lineChannelSecret:string; lineChannelAccessToken:string; databaseUrl:string;
 r2AccountId:string; r2AccessKeyId:string; r2SecretAccessKey:string; r2BucketName:string; backupEncryptionKey:string;
 cronSecret:string; monitoringPassword:string; aiProvider:AiProviderName; geminiApiKey:string; geminiApiKeys:string[];
 openaiApiKey:string; openrouterApiKey:string; groqApiKey:string; groqModel:string; typhoonApiKey:string; typhoonModel:string; tavilyApiKey:string; exaApiKey:string; aiModel:string; aiSmartModel:string; aiHeliumModel:string;
 aiFallbackModels:string[]; aiVisionModel:string; aiMaxOutputTokens:number;
 morningSummaryDefault:string; liffId:string; lineLiffChannelId:string; appBaseUrl:string; imageWorkerUrl:string; imageWorkerSecret:string;
}
function clean(value:string|undefined):string{return(value??"").trim();}
function dedupeTrimmed(values:string[]):string[]{const out:string[]=[];const seen=new Set<string>();for(const value of values){const id=value.trim();if(!id||seen.has(id))continue;seen.add(id);out.push(id);}return out;}
export function dedupeModels(models:string[]):string[]{return dedupeTrimmed(models);}
const NUMBERED_GEMINI_KEY_SLOTS=[2,3,4,5] as const;
export function parseGeminiKeyList(value:string|undefined):string[]{return(value??"").split(/[,\n]/).map(p=>p.trim()).filter(Boolean);}
function numberedGeminiKeys(env:Record<string,string|undefined>,slot:number):string[]{return[clean(env[`GEMINI_API_KEY_${slot}`]),clean(env[`GEMINI_API_KEY${slot}`])];}
export function collectGeminiApiKeys(env:Record<string,string|undefined>):string[]{return dedupeTrimmed([...parseGeminiKeyList(env.GEMINI_API_KEYS),clean(env.GEMINI_API_KEY),...NUMBERED_GEMINI_KEY_SLOTS.flatMap(slot=>numberedGeminiKeys(env,slot))]);}
export function resolveGeminiApiKeys(config:{geminiApiKey?:string;geminiApiKeys?:readonly string[]}):string[]{const listed=config.geminiApiKeys;if(listed&&listed.some(k=>k.trim()))return dedupeTrimmed([...listed]);const single=(config.geminiApiKey??"").trim();return single?[single]:[];}
export function parseModelList(value:string|undefined,fallback:string[]):string[]{const raw=clean(value);if(!raw)return[...fallback];const parsed=dedupeModels(raw.split(","));return parsed.length?parsed:[...fallback];}
function resolveBaseUrl(env:Record<string,string|undefined>):string{const explicit=clean(env.APP_BASE_URL)||clean(env.NEXT_PUBLIC_APP_URL);if(explicit)return explicit.replace(/\/$/,"");const vercel=clean(env.VERCEL_PROJECT_PRODUCTION_URL)||clean(env.VERCEL_URL);if(!vercel)return"";return `https://${vercel.replace(/^https?:\/\//,"").replace(/\/$/,"")}`;}
export function loadConfig(env:Record<string,string|undefined>=process.env):AppConfig{
 const providerRaw=clean(env.AI_PROVIDER).toLowerCase()||"gemini";
 const aiProvider:AiProviderName=providerRaw==="openai"||providerRaw==="openrouter"||providerRaw==="gemini"?providerRaw:"gemini";
 const aiModel=clean(env.AI_MODEL)||DEFAULT_FAST_MODEL;const aiSmartModel=clean(env.AI_SMART_MODEL)||DEFAULT_SMART_MODEL;
 const maxTokens=Number(clean(env.AI_MAX_OUTPUT_TOKENS)||"1024");const morning=clean(env.MORNING_SUMMARY_DEFAULT)||"08:00";
 const liffId=clean(env.NEXT_PUBLIC_LIFF_ID)||clean(env.LIFF_ID);const geminiApiKeys=collectGeminiApiKeys(env);
 return {lineChannelSecret:clean(env.LINE_CHANNEL_SECRET),lineChannelAccessToken:clean(env.LINE_CHANNEL_ACCESS_TOKEN),
 databaseUrl:clean(env.DATABASE_URL)||clean(env.POSTGRES_URL)||clean(env.POSTGRES_PRISMA_URL)||clean(env.POSTGRES_URL_NON_POOLING),
 r2AccountId:clean(env.R2_ACCOUNT_ID),r2AccessKeyId:clean(env.R2_ACCESS_KEY_ID),r2SecretAccessKey:clean(env.R2_SECRET_ACCESS_KEY),r2BucketName:clean(env.R2_BUCKET_NAME),backupEncryptionKey:clean(env.BACKUP_ENCRYPTION_KEY),
 cronSecret:clean(env.CRON_SECRET),monitoringPassword:clean(env.MONITORING_PASSWORD),aiProvider,geminiApiKeys,geminiApiKey:geminiApiKeys[0]??"",openaiApiKey:clean(env.OPENAI_API_KEY),openrouterApiKey:clean(env.OPENROUTER_API_KEY),groqApiKey:clean(env.GROQ_API_KEY),groqModel:clean(env.GROQ_MODEL)||"openai/gpt-oss-20b",typhoonApiKey:clean(env.TYPHOON_API_KEY),typhoonModel:clean(env.TYPHOON_MODEL)||"typhoon-v2.5-30b-a3b-instruct",tavilyApiKey:clean(env.TAVILY_API_KEY),exaApiKey:clean(env.EXA_API_KEY),
 aiModel,aiSmartModel,aiHeliumModel:clean(env.GEMINI_HELIUM_MODEL)||"gemini-helium",aiFallbackModels:parseModelList(env.AI_FALLBACK_MODELS,DEFAULT_FALLBACK_MODELS),aiVisionModel:clean(env.AI_VISION_MODEL)||aiModel,
 aiMaxOutputTokens:Number.isFinite(maxTokens)&&maxTokens>0?Math.min(maxTokens,4096):1024,morningSummaryDefault:/^\d{2}:\d{2}$/.test(morning)?morning:"08:00",
 liffId,lineLiffChannelId:clean(env.LINE_LIFF_CHANNEL_ID),appBaseUrl:resolveBaseUrl(env),imageWorkerUrl:clean(env.IMAGE_WORKER_URL),imageWorkerSecret:clean(env.IMAGE_WORKER_SECRET)};
}
export function magicLinkSecret(config:Pick<AppConfig,"lineChannelSecret"|"cronSecret">):string{return config.lineChannelSecret||config.cronSecret;}
export function liffChannelId(config:Pick<AppConfig,"lineLiffChannelId"|"liffId">):string{return config.lineLiffChannelId||config.liffId.split("-")[0]||"";}
