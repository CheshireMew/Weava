import {blockControlSchema} from './blocks.ts';
import * as z from 'zod';
import { siteInfoSchema } from './site-info.ts';
import { sidebarSchema } from './site-presentation.ts';
import { referralLinksSchema } from './referral-links.ts';
import { apiErrorSchema as errorSchema } from './session-api.ts';
export { errorSchema };
import { publicationPlanSchema, publicationPlanValueSchema } from './publication-plans.ts';
import { advertisementsSchema } from './advertisements.ts';
import {writingSnippetSchema} from './writing.ts';
import {maximumMediaUploadBytes} from './media-rules.ts';
export const mediaUploadLimits=z.object({image:z.number().int().min(1024).max(maximumMediaUploadBytes),video:z.number().int().min(1024).max(maximumMediaUploadBytes),audio:z.number().int().min(1024).max(maximumMediaUploadBytes),file:z.number().int().min(1024).max(maximumMediaUploadBytes),staging:z.number().int().min(1024).max(8*1024*1024*1024)}).refine(value=>value.staging>=Math.max(value.image,value.video,value.audio,value.file),'暂存容量不能小于最大的单文件限制。');
import { blockSchema, entrySchema, typeSchema, layoutSchema, contentViewSchema, creationTemplateSchema, mediaGroupSchema, imagePresetSchema, imageSpecSchema, fieldSchema, fieldWidgetSchema, siteSeoSchema, type Navigation } from './index.ts';
export { blockSchema, entrySchema, typeSchema, layoutSchema, contentViewSchema, creationTemplateSchema, mediaGroupSchema, imagePresetSchema, imageSpecSchema, fieldSchema, fieldWidgetSchema };
export const id = z.string().min(1), revision = z.number().int().positive(), nullableRevision = revision.nullable();
export const jsonObject = z.record(z.string(), z.unknown());
export const empty = z.object({}).strict();
export const record = <T extends z.ZodType>(value: T) => z.object({ id, revision, value, updatedAt: z.string(), published: z.boolean().optional(), hasChanges: z.boolean().optional() });
export const save = <T extends z.ZodType>(value: T) => z.object({ value, revision: nullableRevision.optional() });
export const page = <T extends z.ZodType>(items: T) => z.object({ items: z.array(items), page: z.number(), pageSize: z.number(), total: z.number(), pages: z.number() });
const navigation: z.ZodType<Navigation> = z.lazy(() => z.object({ label: z.string(), url: z.string(), children: z.array(navigation).optional() }));
export const themeConfig = z.object({ accent: z.string(), background: z.string(), font: z.string(), width: z.number(), radius: z.number(), spacing: z.number() });
export const termSchema = z.object({ id, kind: z.enum(['category','tag']), label: z.string(), slug: z.string(), parentId: z.string().optional(), archived: z.boolean().optional() });
export const settingsSchema = z.object({ mediaUploadLimits:mediaUploadLimits.optional(),rssMode:z.enum(['summary','full']).optional(),featuredOrder:z.array(z.string()).max(1000).optional(),sidebar:sidebarSchema.optional(),siteInfo:siteInfoSchema.optional(),referralLinks:referralLinksSchema.optional(),name: z.string(), domain: z.string(), language: z.string(), timezone: z.string(), description: z.string(), logo: z.string(), theme: z.string(), navigation: z.array(navigation), footer: z.string(), themeConfig, advertisements: advertisementsSchema.optional(),
  taxonomies: z.array(termSchema.partial().extend({ id, label: z.string(), description: z.string().optional() })), extensions: jsonObject, sourceUrl: z.string(), commentModeration: z.boolean().optional(), themeSettings: z.record(z.string(),themeConfig).optional(), seo: siteSeoSchema.optional(), regions: z.object({ header:z.string().optional(), before:z.string().optional(), after:z.string().optional(), footer:z.string().optional() }).optional() });
export const entryRecord = record(entrySchema);
export const referenceRecord = record(entrySchema.pick({ id:true, title:true, path:true, kind:true, type:true }));
export const layoutRecord = record(layoutSchema).extend({ revision:nullableRevision,builtIn:z.boolean().optional() });
export const entrySummarySchema = entrySchema.omit({ document:true, blocks:true, compatibility:true, source:true, fields:true }).extend({ fields: jsonObject.optional() });
export const entrySummaryRecord = record(entrySummarySchema).extend({
  schedules:z.array(z.object({id,revision,dueAt:z.string(),status:z.enum(['scheduled','running','failed']),error:z.string().optional()})).optional(),
  thumbnail:z.string().optional(),
  thumbnailSrcset:z.string().optional(),
  thumbnailSizes:z.string().optional(),
  publication:z.object({path:z.string(),publishedAt:z.string().optional()}).optional(),
  metrics:z.object({likes:z.number().int().nonnegative().optional(),comments:z.number().int().nonnegative().optional(),views:z.number().int().nonnegative().optional()}).optional(),
});
export const publishedEntrySchema = entrySchema.extend({ html:z.string(), modifiedAt:z.string(), revisionId:revision });
export const redirectSchema = z.object({ target:z.string(), entryId:z.string().optional(), disabled:z.boolean().optional() });
export const releaseSchema = z.object({ id, createdAt:z.string(), entries:z.array(publishedEntrySchema), settings:settingsSchema, types:z.array(typeSchema), label:z.string(), redirects:z.record(z.string(),redirectSchema).optional(), terms:z.array(termSchema).optional(), layouts:z.array(layoutSchema).optional() });
export const publishOptions = z.object({ candidateId:id.optional(), applicationId:id.optional(), scope:z.enum(['all','entries','settings','layouts','terms','routes']).optional(), ids:z.array(id).optional(), label:z.string().optional(), failAt:z.string().optional(), jobId:z.string().optional(), revisions:z.record(z.string(),revision).optional(), settingsRevision:revision.optional(), baseReleaseId:z.string().nullable().optional(), reviewRevision:z.number().int().nullable().optional(), versions:z.record(z.string(),revision).optional(), withdrawIds:z.array(id).optional(), withdrawRevisions:z.record(z.string(),revision).optional() });
export const publicationReview = z.object({ scope:z.string(), baseReleaseId:z.string().nullable(), settingsChanged:z.boolean(), typesChanged:z.boolean().optional(), affectedTypes:z.array(id).optional(), layoutsChanged:z.boolean(), routesChanged:z.boolean(), termsChanged:z.boolean(), entries:z.array(z.object({ id, title:z.string(), path:z.string(), url:z.string().optional(), cover:z.string().default(''), description:z.string().default(''), author:z.string().default(''), visibility:z.enum(['public','private']).default('public'), revision:revision.optional(), action:z.enum(['add','update']) })), removed:z.array(z.object({ id,title:z.string(),path:z.string() })), options:publishOptions,timings:z.record(z.string(),z.number().nonnegative()).optional() });
export const rollbackReview=z.object({id,currentUnavailable:z.boolean().optional(),baseReleaseId:id.nullable(),review:z.string(),createdAt:z.string(),label:z.string(),settingsChanged:z.boolean(),layoutsChanged:z.boolean(),typesChanged:z.boolean(),termsChanged:z.boolean(),routesChanged:z.boolean(),entries:z.array(z.object({id,title:z.string(),path:z.string(),action:z.enum(['add','update'])})),removed:z.array(z.object({id,title:z.string(),path:z.string()}))});
export const jobSchema = z.object({ id, operation:z.string(), status:z.enum(['queued','running','complete','failed','recovery_required','cancelled']), createdAt:z.string(), updatedAt:z.string(), message:z.string(), result:z.unknown().optional().describe('Result depends on operation; read its operation-specific contract.'), payload:jsonObject.optional(), workerPid:z.number().optional(),deadlineAt:z.number().optional(),heartbeatAt:z.number().optional(),cancelRequestedAt:z.number().optional(), errorStatus:z.number().int().min(400).max(599).optional(), errorDetails:z.unknown().optional() });
export const fieldIssue = z.object({ path:z.string(), message:z.string(), code:z.string() });
export const entryCheck = z.object({ valid:z.boolean(), errors:z.array(fieldIssue), value:entrySchema.optional() });
export const actionVersion = z.object({ id, revision });
export const planDefinition = publicationPlanSchema;
export const planValue = publicationPlanValueSchema;
export const scheduleValue = z.object({ id,entryId:id,entryRevision:revision,dueAt:z.string(),status:z.enum(['scheduled','running','failed','complete','cancelled']),attempts:z.number(),createdAt:z.string(),completedAt:z.string().optional(),releaseId:z.string().optional(),error:z.string().optional() });
export const focalPoint = z.object({ x:z.number().min(0).max(100),y:z.number().min(0).max(100) });
// Imported media can predate creation-date tracking. Preserve that unknown date
// rather than rejecting the whole library or inventing a creation timestamp.
export const mediaValue = z.looseObject({ id:z.string().optional(),name:z.string(),url:z.string(),bytes:z.number(),createdAt:z.string().optional(),alt:z.string().optional(),caption:z.string().optional(),archived:z.boolean().optional(),groupId:z.string().nullable().optional(),focalPoint:focalPoint.optional(),width:z.number().optional(),height:z.number().optional(),parentId:z.string().optional(),derivatives:z.array(z.object({ url:z.string(),width:z.number(),height:z.number().optional(),bytes:z.number().optional() })).optional() });
export const mediaRecord = record(mediaValue.extend({ optimization:z.object({status:z.enum(['pending','complete','skipped','failed']),error:z.string().optional()}).optional() }));
export const variantRecord = record(z.object({ id,parentId:id,url:z.string(),width:z.number(),height:z.number(),bytes:z.number(),spec:imageSpecSchema,focalPoint,createdAt:z.string() }));
export {commentSchema} from './engagement.ts';
export const bulkInput = z.object({ items:z.array(actionVersion).min(1).max(200),changes:z.array(z.object({ field:z.string(),mode:z.enum(['replace','append','clear']),value:z.unknown().optional() })).min(1).max(30) });
export const bulkPreview = z.object({ review:z.string(),items:z.array(z.object({ id,title:z.string(),revision,before:entrySchema,after:entrySchema })) });
export const redirectEdit = z.object({ source:z.string(),target:z.string(),entryId:z.string().optional(),disabled:z.boolean().optional(),revision:nullableRevision });
export const redirectBatch = z.object({ items:z.array(redirectEdit).min(1).max(500) });
export const redirectPreview = z.object({ review:z.string(),items:z.array(redirectEdit.extend({ value:redirectSchema })) });
export const historicalEntry = z.object({ id,revision,value:entrySchema,createdAt:z.string(),label:z.string() });
export const change = z.object({ path:z.string(),before:z.unknown().optional(),after:z.unknown().optional(),beforeHtml:z.string().optional(),afterHtml:z.string().optional() });
export const mergeInput = z.object({ id,baseRevision:z.number().int().min(0),value:entrySchema,choices:z.record(z.string(),z.enum(['local','remote'])).optional() });
export const mergePreview = z.object({ id,base:historicalEntry.extend({revision:z.number().int().min(0)}),local:entrySchema,remote:entryRecord,merged:entrySchema,conflicts:z.array(z.object({ path:z.string(),base:z.unknown().optional(),local:z.unknown().optional(),remote:z.unknown().optional(),localHtml:z.string().optional(),remoteHtml:z.string().optional() })),changes:z.array(change) });
export const extensionDiagnostic = z.object({ id,label:z.string(),version:z.string(),enabled:z.boolean(),status:z.enum(['active','disabled','failed','blocked']),error:z.string().optional(),dependencies:z.array(z.object({ id,minVersion:z.string().optional() })),schemaVersion:z.number(),installedSchema:z.number(),configRevision:nullableRevision,backup:z.string().optional(),taskError:z.string().optional() });
export const retention = z.object({ before:z.string(),keepReleases:z.number().int().positive().optional(),keepRevisions:z.number().int().positive().optional() });
export const archivePreview = z.object({ options:retention,releases:z.number(),revisions:z.number(),protectedReleases:z.number(),protectedRevisions:z.number(),review:z.string() });
export const archiveInfo = z.looseObject({ id,createdAt:z.string(),releases:z.number(),revisions:z.number() });
export const exchange = z.object({ version:z.literal(1),settings:settingsSchema.optional(),types:z.array(typeSchema).optional(),entries:z.array(entrySchema).optional(),terms:z.array(termSchema).optional(),layouts:z.array(layoutSchema).optional(),contentViews:z.array(contentViewSchema).optional(),creationTemplates:z.array(creationTemplateSchema).optional(),writingSnippets:z.array(writingSnippetSchema).optional(),redirects:z.record(z.string(),redirectSchema).optional() });
export const importOptions = z.object({ mode:z.enum(['create','merge']).optional(),dryRun:z.boolean().optional(),revisions:z.record(z.string(),revision).optional() });
export const importRequestSchema=z.object({value:exchange,options:importOptions.optional()});
export const importResult = z.object({ created:z.array(z.string()),updated:z.array(z.string()),unchanged:z.array(z.string()),dryRun:z.boolean().optional() });
export const wxrOptions = importOptions.extend({ settings:z.boolean().optional(),downloadMedia:z.boolean().optional(),mediaDirectory:z.string().min(1).max(4096).optional(),comments:z.boolean().optional(),review:z.object({ fingerprint:z.string(),revision:z.number(),releaseId:z.string().nullable(),options:z.string() }).optional() });
export const wxrReport = z.looseObject({ source:z.string(),fingerprint:z.string(),totalItems:z.number(),entries:z.number(),pages:z.number(),content:z.number(),dryRun:z.boolean(),exchange:importResult,downloaded:z.number(),importedComments:z.number(),sourcePath:z.string().nullable() });
export const seoAudit = z.object({
  id, rulesVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]), createdAt: z.string(), releaseId: z.string(), basis: z.string(), target: z.enum(['draft', 'published']),
  coverage: z.object({ eligible: z.number(), checked: z.number(), unavailable: z.number(), excludedPrivate: z.number(), source: z.string(), paginationChecked: z.number(), linkDiscoveryComplete: z.boolean() }),
  pages: z.array(z.object({ id, path: z.string(), revision: z.number(), status: z.enum(['checked', 'unavailable']), indexable: z.boolean().optional(), canonical: z.string().optional(), httpStatus: z.number().optional(),
    facts: z.object({ title: z.string(), description: z.string(), contentHash: z.string(), links: z.array(z.string()) }).optional() })),
  findings: z.array(z.object({ id, rule: z.string(), severity: z.enum(['error', 'warning', 'info']), entryId: z.string(), path: z.string(), message: z.string(), action: z.string(), evidence: z.string(), groupId: id.optional() })),
  duplicateGroups: z.array(z.object({ id, rule: z.string(), paths: z.array(z.string()) })).optional(), stale: z.boolean(),
  crawl: z.object({ releaseId: z.string(), origin: z.string(), pending: z.array(z.string()), visited: z.array(z.string()), complete: z.boolean(),
    documents: z.object({ robots: z.object({ status: z.number(), text: z.string() }).optional(), sitemaps: z.record(z.string(), z.object({ status: z.number(), urls: z.array(z.string()), index: z.boolean() })) }).optional() }).optional(),
});
export const metadata = z.object({ title:z.string(),socialTitle:z.string(),description:z.string(),canonical:z.string(),robots:z.string(),image:z.string(),imageAlt:z.string(),ogType:z.string(),language:z.string(),siteName:z.string(),schema:jsonObject,indexable:z.boolean(),pagination:z.record(z.string(),z.number()) });
export const metadataPreview = metadata.pick({title:true,socialTitle:true,description:true,canonical:true,image:true,imageAlt:true,siteName:true,indexable:true}).extend({
  sources: z.object({ title: z.string(), description: z.string(), image: z.string() }).optional(),
});
export const geoStatus = z.object({ available:z.boolean(),updating:z.boolean(),provider:z.string(),license:z.string(),attributionUrl:z.string(),updatedAt:z.string().nullable(),builtAt:z.string().nullable(),checkedAt:z.string().nullable(),error:z.string().nullable() });
export const usage = z.object({ kind:z.string(),id:z.string(),label:z.string() });
export const stateSchema = z.object({ authors:z.array(z.string()).optional(),siteIcon:z.string().optional(),features:z.array(z.enum(['content','media','analytics','engagement'])).optional(),siteBuild:z.string().optional(),settings:record(settingsSchema),publicationWarning:z.string().optional(),settingsPending:z.boolean().optional(),application:jobSchema.optional(),termsPending:z.boolean().optional(),siteInfo:siteInfoSchema.optional(),types:z.array(record(typeSchema)),contentViews:z.array(record(contentViewSchema)),creationTemplates:z.array(record(creationTemplateSchema)),terms:z.array(record(termSchema)),layouts:z.array(layoutRecord),schedules:z.array(record(scheduleValue)),publicationPlans:z.array(record(planValue)),entries:z.array(entrySummaryRecord),entryCount:z.object({ n:z.number() }),media:z.array(mediaRecord),jobs:z.array(jobSchema),releases:z.array(z.object({ id,created_at:z.string() })),themes:z.array(z.object({ id,label:z.string() })),extensionPanels:z.array(z.object({ id,label:z.string(),themes:z.array(z.string()).optional(),fields:z.array(fieldSchema) })),fieldWidgets:z.record(z.string(),fieldWidgetSchema),extensionBlocks:z.array(z.string()),extensionBlockDefinitions:z.record(z.string(),z.object({ label:z.string(),fields:z.array(blockControlSchema) })),extensions:z.array(extensionDiagnostic),program:z.looseObject({ selected:z.boolean(),framework:z.string(),databaseSchema:z.number() }) });
