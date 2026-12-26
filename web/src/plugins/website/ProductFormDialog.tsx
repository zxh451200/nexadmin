import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { ConstantPicker } from '@/framework/components/ConstantPicker'
import {
  LocaleFormActions,
  LocaleFormProvider,
  LocalizedField,
  LocaleFormHeader,
  SharedFieldShell,
  useLocaleForm,
  useSharedField,
  type TranslateBatch,
} from '@/framework/components/i18n'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SwitchRow } from '@/framework/components/SwitchField'
import { TagsInput } from '@/framework/components/TagsInput'
import { FormSection } from '@/framework/components/FormLayout'
import { ImageUrlField } from '@/framework/components/ImageUrlField'
import { Uploader } from '@/framework/components/Uploader'
import { VideoUrlField } from '@/framework/components/VideoUrlField'
import { slugify } from './format'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { EditorSchemaGate } from './EditorSchemaGate'
import { translateContent, useI18nSchema, useLanguages, useProductCategories, useSaveProduct, type ProductSpec, type SiteProduct } from './api'
import {
  IMAGES_MAX,
  maxKeywords,
  buildCatTree,
  flattenCatTree,
  parseNum,
  useCurrencyOptions,
  usePortOptions,
  usePaymentTermOptions,
  useUnitOptions,
  safeParseArray,
  parseCertifications,
  CERT_SEPARATORS,
  splitCertifications,
  safeParseSpecs,
} from './shared'
import { CategoryPicker } from './CategoryPicker'

/** 图集：宫格图块（批量直传、拖拽排序、点块看大图、悬停删除），上限与后端 maxImagesPerProduct 对齐；
 * 「从文件库选择」由 Uploader 的 image 内建入口提供（缩略图网格弹窗，勾选即追加）。 */
function ImagesField({
  images, onChange, disabled,
}: {
  images: string[]
  onChange: (images: string[]) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const atLimit = images.length >= IMAGES_MAX
  return (
    <SharedGroup label={t('plugin_website.product.images')}>
      <Uploader
        kind="image"
        visibility="public"
        multiple
        maxCount={IMAGES_MAX}
        disabled={disabled}
        value={images.map((url) => ({
          id: url,
          url,
          name: decodeURIComponent(url.split('/').pop() ?? url),
          size: 0,
          type: 'image/*',
        }))}
        onChange={(files) => onChange(files.map((f) => f.url))}
        entryFluid
      />
      {atLimit ? (
        <p className="text-xs text-muted-foreground">{t('plugin_website.product.imageLimit', { max: IMAGES_MAX })}</p>
      ) : null}
    </SharedGroup>
  )
}

/** 动态属性编辑器：对标阿里的类目属性，label/value 成对增删（服务端按 JSON 文本列存）。 */
function SpecsEditor({
  specs, onChange, disabled,
}: {
  specs: ProductSpec[]
  onChange: (specs: ProductSpec[]) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2">
      {specs.map((sp, i) => (
        <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={sp.label}
            maxLength={100}
            disabled={disabled}
            onChange={(e) => onChange(specs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
            placeholder={t('plugin_website.product.specLabel')}
            aria-label={t('plugin_website.product.specLabel')}
            className="w-full sm:w-40"
          />
          <Input
            value={sp.value}
            maxLength={500}
            disabled={disabled}
            onChange={(e) => onChange(specs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            placeholder={t('plugin_website.product.specValue')}
            aria-label={t('plugin_website.product.specValue')}
            className="min-w-0 flex-1"
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 self-end text-destructive sm:h-9 sm:w-9 sm:self-auto"
            disabled={disabled}
            aria-label={t('common.delete')}
            onClick={() => onChange(specs.filter((_, j) => j !== i))}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ))}
      <Button
        variant="link"
        size="sm"
        className="h-11 w-fit justify-start p-0 sm:h-8"
        disabled={disabled}
        onClick={() => onChange([...specs, { label: '', value: '' }])}
      >
        <Plus aria-hidden="true" />
        {t('plugin_website.product.specAdd')}
      </Button>
    </div>
  )
}

/**
 * 表单主体：整份表单只有一套，切语言换的是数据源。
 * 可翻译字段（标题/关键词/摘要/SEO/详情）交给 LocaleFormProvider；
 * 图片、价格与类目这类共用字段留在本地 state，译文态下置灰。
 */
function ProductFormBody({
  onOpenChange, editing,
}: {
  onOpenChange: (v: boolean) => void
  editing: SiteProduct | null
}) {
  const { t } = useTranslation()
  const save = useSaveProduct()
  const { data: categories = [] } = useProductCategories()
  const lf = useLocaleForm()
  const { disabled: sharedDisabled } = useSharedField()
  const [slug, setSlug] = useState(editing?.slug ?? '')
  const [coverUrl, setCoverUrl] = useState(editing?.coverUrl ?? '')
  const [images, setImages] = useState<string[]>(() => safeParseArray(editing?.imagesJson))
  const [videoUrl, setVideoUrl] = useState(editing?.videoUrl ?? '')
  const [priceMin, setPriceMin] = useState(editing?.priceMin ? String(editing.priceMin) : '')
  const [priceMax, setPriceMax] = useState(editing?.priceMax ? String(editing.priceMax) : '')
  const [currency, setCurrency] = useState(editing?.currency ?? 'USD')
  const currencyOptions = useCurrencyOptions()
  const unitOptions = useUnitOptions()
  const [priceUnit, setPriceUnit] = useState(editing?.priceUnit ?? '')
  const [moq, setMoq] = useState(editing?.moq ? String(editing.moq) : '')
  const [leadTimeDays, setLeadTimeDays] = useState(editing?.leadTimeDays ? String(editing.leadTimeDays) : '')
  const [freightAmount, setFreightAmount] = useState(editing?.freightAmount ? String(editing.freightAmount) : '')
  const [port, setPort] = useState(editing?.port ?? '')
  const [paymentTerms, setPaymentTerms] = useState(editing?.paymentTerms ?? '')
  // 认证资质：库里是 JSON 数组，表单里一行逗号分隔（CE, UL 1973, UN38.3）
  const [certifications, setCertifications] = useState(() => parseCertifications(editing?.certificationsJson))
  const portOptions = usePortOptions()
  const paymentTermOptions = usePaymentTermOptions()
  const [specs, setSpecs] = useState<ProductSpec[]>(() => safeParseSpecs(editing?.specsJson))
  const [seoKeywords, setSeoKeywords] = useState(editing?.seoKeywords ?? '')
  const [noindex, setNoindex] = useState(editing?.noindex ?? false)
  const [author, setAuthor] = useState(editing?.author ?? '')
  const [catIds, setCatIds] = useState<string[]>(() => (editing?.categories ?? []).map((c) => c.id))
  const flatCats = useMemo(() => flattenCatTree(buildCatTree(categories)), [categories])
  // slug 是所有语言共用的，但每门语言有各自的路径前缀；提示按当前编辑的语言拼。
  const pathPrefix = lf.locales.find((l) => l.code === lf.active)?.prefix
  const productPath = `${pathPrefix ? `/${pathPrefix}` : ''}/products/${slug || '…'}`
  // 站内相对路径或绝对地址；别的一律拦住，否则存下去就是死链（公开页还有 og:image 跟着指向它）。
  const coverInvalid = coverUrl.trim() !== '' && !/^(https?:\/\/|\/)/i.test(coverUrl.trim())
  const online = lf.publishedOf(lf.defaultLocale)

  const submit = async () => {
    const base = lf.baseValues()
    if (!(base.title ?? '').trim()) {
      toast.error(t('plugin_website.product.required'))
      return
    }
    if (coverInvalid) {
      toast.error(t('plugin_website.fields.coverInvalid'))
      return
    }
    try {
      await save.mutateAsync({
        id: editing?.id,
        data: {
          // slug 留空 = 服务端按标题走 pkg/slug 行业标准生成；前端预填同一算法只是省一次输入
          slug: slug.trim() || slugify(base.title ?? ''),
          coverUrl,
          images: images.map((img) => img.trim()).filter(Boolean),
          videoUrl,
          priceMin: parseNum(priceMin),
          priceMax: parseNum(priceMax),
          currency,
          priceUnit,
          moq: parseNum(moq),
          leadTimeDays: parseNum(leadTimeDays),
          freightAmount: parseNum(freightAmount),
          port,
          paymentTerms,
          certifications: splitCertifications(certifications),
          specs: specs.filter((sp) => sp.label.trim() || sp.value.trim()),
          categoryIds: catIds,
          noindex,
          author,
          seoKeywords,
          status: online ? 'online' : 'draft',
          // 只有上架态才触发英文母本校验；publishedJson 的按语言发布与新闻同机制
          publishedJson: lf.serialize().publishedJson,
          i18nJson: lf.serialize().i18nJson,
          // 行上的裸列永远存原文
          title: base.title ?? '',
          keywords: base.keywords ?? '',
          summary: base.summary ?? '',
          seoTitle: base.seoTitle ?? '',
          seoDesc: base.seoDesc ?? '',
          content: base.content ?? '',
        },
      })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      side="right"
      size="lg"
      title={editing ? t('plugin_website.product.edit') : t('plugin_website.product.create')}
      footer={
        <>
          <Button variant="outline" className="h-11 md:h-9" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button className="h-11 md:h-9" disabled={save.isPending} onClick={() => void submit()}>
            {save.isPending ? t('common.loading') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 [&_input]:h-11 md:[&_input]:h-8">
        <LocaleFormHeader hint={t('plugin_website.i18n.switchHint')} />
        <FormSection title={t('plugin_website.product.basicSection')}>
          <LocalizedField fieldKey="title" required />
          <LocalizedField fieldKey="keywords" aiTarget="keywords" tags={{ max: maxKeywords }} placeholder={t('plugin_website.fields.productKeywordsPlaceholder')} />
          <LocalizedField fieldKey="summary" />
          <div className="grid grid-cols-1 gap-3">
            <SharedFieldShell labelKey="plugin_website.fields.slug">
              <Input
                maxLength={64}
                value={slug}
                disabled={sharedDisabled}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={t('plugin_website.fields.slugAuto')}
                className="font-mono"
              />
              <span className="truncate text-xs text-muted-foreground">{productPath}</span>
            </SharedFieldShell>
            <SharedFieldShell labelKey="plugin_website.product.categories">
              <CategoryPicker value={catIds} onChange={setCatIds} categories={flatCats} disabled={sharedDisabled} showChildHint />
            </SharedFieldShell>
          </div>
        </FormSection>
        <FormSection title={t('plugin_website.product.imageSection')}>
          {/* 封面与视频：输入行在上、预览/上传卡在下——先填地址再看效果（previewBelow 纵向形态） */}
          <SharedFieldShell labelKey="plugin_website.fields.coverUrl">
            <ImageUrlField
              value={coverUrl}
              onChange={setCoverUrl}
              disabled={sharedDisabled}
              title={t('plugin_website.product.coverUpload')}
              hint={t('plugin_website.product.coverHint')}
              placeholder="https://…"
              crop={{ width: 800, height: 800 }}
              previewBelow
              aria-label={t('plugin_website.fields.coverUrl')}
            />
            {coverInvalid ? (
              <span className="text-xs text-destructive">{t('plugin_website.fields.coverInvalid')}</span>
            ) : null}
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.videoUrl">
            <VideoUrlField
              value={videoUrl}
              onChange={setVideoUrl}
              disabled={sharedDisabled}
              title={t('plugin_website.product.videoUrl')}
              hint={t('plugin_website.product.videoHint')}
              placeholder="https://…"
              previewBelow
              aria-label={t('plugin_website.product.videoUrl')}
            />
          </SharedFieldShell>
          <ImagesField images={images} onChange={setImages} disabled={sharedDisabled} />
        </FormSection>
        <FormSection title={t('plugin_website.product.tradeSection')}>
        {/* 价格与交期字段统一单列纵向，和全站表单弹窗保持一致 */}
        <div className="grid grid-cols-1 gap-3">
          <SharedFieldShell labelKey="plugin_website.product.priceMin">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={priceMin}
              disabled={sharedDisabled}
              onChange={(e) => setPriceMin(e.target.value)}
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.priceMax">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={priceMax}
              disabled={sharedDisabled}
              onChange={(e) => setPriceMax(e.target.value)}
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.currency">
            <ConstantPicker
              value={currency}
              onChange={setCurrency}
              options={currencyOptions}
              placeholder="USD"
              disabled={sharedDisabled}
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.priceUnit">
            <ConstantPicker
              value={priceUnit}
              onChange={setPriceUnit}
              options={unitOptions}
              placeholder="piece"
              disabled={sharedDisabled}
              allowCustom
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.moq">
            <Input
              type="number"
              min="0"
              value={moq}
              disabled={sharedDisabled}
              onChange={(e) => setMoq(e.target.value)}
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.leadTimeDays">
            <Input
              type="number"
              min="0"
              value={leadTimeDays}
              disabled={sharedDisabled}
              onChange={(e) => setLeadTimeDays(e.target.value)}
            />
          </SharedFieldShell>
        </div>
        <div className="grid grid-cols-1 gap-3">
          <SharedFieldShell labelKey="plugin_website.product.port">
            <ConstantPicker
              value={port}
              onChange={setPort}
              options={portOptions}
              multiple
              placeholder={t('plugin_website.product.portPlaceholder')}
              disabled={sharedDisabled}
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.paymentTerms">
            <ConstantPicker
              value={paymentTerms}
              onChange={setPaymentTerms}
              options={paymentTermOptions}
              multiple
              placeholder="T/T, L/C"
              disabled={sharedDisabled}
            />
          </SharedFieldShell>
          <SharedFieldShell labelKey="plugin_website.product.freightAmount">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={freightAmount}
              placeholder="0"
              disabled={sharedDisabled}
              onChange={(e) => setFreightAmount(e.target.value)}
            />
          </SharedFieldShell>
        </div>
        {/* 认证资质不做固定下拉：各行业认证差异大（CE/UL/UN38.3/IEC/ISO/FCC…），
            运营直接写名字，详情页按名称自动配图标。标签形态与搜索关键词同款，
            但词内允许空格（UL 1973、ISO 9001），只按逗号/顿号/分号收词。
            独占整行：标签墙换行后会比单行输入框高一截，并排就高低参差。 */}
        <SharedFieldShell labelKey="plugin_website.product.certifications" hint={t('plugin_website.hint.certifications')}>
          <TagsInput
            value={certifications}
            onChange={setCertifications}
            separators={CERT_SEPARATORS}
            joinWith=", "
            placeholder="CE, UL 1973, UN38.3, ISO 9001"
            ariaLabel={t('plugin_website.product.certifications')}
            disabled={sharedDisabled}
          />
        </SharedFieldShell>
        <SharedGroup label={t('plugin_website.product.specs')}>
          <SpecsEditor specs={specs} onChange={setSpecs} disabled={sharedDisabled} />
        </SharedGroup>
        </FormSection>
        <FormSection title={t('plugin_website.product.detailSection')}>
          <LocalizedField fieldKey="content" className="min-h-40" />
          {/* SEO 标题/描述纵向排：两列并排时短输入框配高文本域，高低参差看着乱 */}
          <LocalizedField fieldKey="seoTitle" />
          <LocalizedField fieldKey="seoDesc" />
          <LocaleFormActions />
          <SharedFieldShell labelKey="plugin_website.fields.productSeoKeywords">
            <Input
              value={seoKeywords}
              maxLength={300}
              disabled={sharedDisabled}
              onChange={(e) => setSeoKeywords(e.target.value)}
              placeholder={t('plugin_website.fields.seoKeywords')}
            />
          </SharedFieldShell>
        </FormSection>
        <FormSection title={t('plugin_website.product.publishSection')}>
          {/* 卡片里只放开关：作者是个普通文本框，混进开关卡片只会变成「标签在左、小输入框挂在右边缘」的怪行 */}
          <div className="divide-y divide-border rounded-lg border border-border">
            <SwitchRow
              bare
              className="px-3 py-2.5"
              label={t('plugin_website.fields.published')}
              checked={online}
              onCheckedChange={(on) => lf.setPublishedOf(lf.defaultLocale, on)}
            />
            <SwitchRow
              bare
              className="px-3 py-2.5"
              label={t('plugin_website.fields.noindex')}
              checked={noindex}
              onCheckedChange={setNoindex}
            />
          </div>
          <SharedFieldShell labelKey="plugin_website.fields.author">
            <Input
              value={author}
              maxLength={64}
              disabled={sharedDisabled}
              onChange={(e) => setAuthor(e.target.value)}
            />
          </SharedFieldShell>
        </FormSection>
      </div>
    </ResponsiveDialog>
  )
}

/** 分组外壳：与 SharedFieldShell 同款标签行，但外层是 div（组里第一颗控件不能被 label 认领）。
 * action 挂在标签行右端（如图集的「从文件库选择」），不占内容区高度。 */
function SharedGroup({ label, action, children }: { label: ReactNode; action?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  const { isSource } = useLocaleForm()
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className={cn('inline-flex items-center gap-1.5', !isSource && 'text-muted-foreground')}>
          <span className="inline-flex items-baseline">{label}</span>
          {!isSource ? (
            <span className="rounded border px-1 text-[10px] font-semibold">{t('localeForm.sharedTag')}</span>
          ) : null}
        </span>
        {action}
      </div>
      {children}
    </div>
  )
}

export function ProductFormDialog({
  onOpenChange, editing, initialLocale,
}: {
  onOpenChange: (v: boolean) => void
  editing: SiteProduct | null
  initialLocale?: string
}) {
  const { data: languages = [] } = useLanguages()
  const { data: schema, isError, refetch } = useI18nSchema('product')
  const defaultLocale = languages.find((l) => l.default)?.code ?? ''
  // 传输函数交给框架组件：它不认识插件路由，只负责按格式分批调用。
  const translate = useCallback<TranslateBatch>(
    (texts, to, format) => translateContent('product', texts, defaultLocale, to, format),
    [defaultLocale],
  )

  // schema 与语言清单是表单的前提，没到货前不给渲染——否则会闪出一个没有字段的空表单。
  if (!schema || !defaultLocale) {
    return <EditorSchemaGate onOpenChange={onOpenChange} error={isError} onRetry={() => void refetch()} />
  }

  return (
    <LocaleFormProvider
      schema={schema}
      locales={languages}
      defaultLocale={defaultLocale}
      base={{
        title: editing?.title ?? '',
        keywords: editing?.keywords ?? '',
        summary: editing?.summary ?? '',
        seoTitle: editing?.seoTitle ?? '',
        seoDesc: editing?.seoDesc ?? '',
        seoKeywords: editing?.seoKeywords ?? '',
        content: editing?.content ?? '',
      }}
      i18nJson={editing?.i18nJson}
      publishedJson={editing?.publishedJson}
      sourcePublished={editing?.status === 'online'}
      initialLocale={initialLocale}
      translate={translate}
    >
      <ProductFormBody onOpenChange={onOpenChange} editing={editing} />
    </LocaleFormProvider>
  )
}
