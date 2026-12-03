import { i18n } from "../i18n"
import { FullSlug, joinSegments, pathToRoot } from "../util/path"
import { JSResourceToScriptElement } from "../util/resources"
import { googleFontHref } from "../util/theme"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"

function absolutePageUrl(baseUrl: string, slug?: string): string {
  const origin = `https://${baseUrl}`
  if (!slug || slug === "index" || slug === "404") {
    return `${origin}/`
  }
  return `${origin}/${slug}`
}

function socialImageUrl(baseUrl: string, socialImage?: unknown): string {
  const fallback = `https://${baseUrl}/static/og.jpg`
  if (typeof socialImage !== "string" || socialImage.trim() === "") {
    return fallback
  }
  const value = socialImage.trim()
  if (/^https?:\/\//i.test(value)) {
    return value
  }
  const path = value.replace(/^\/+/, "")
  const underStatic = path.startsWith("static/") ? path : `static/${path}`
  return `https://${baseUrl}/${underStatic}`
}

function imageMimeType(imageUrl: string): string {
  const path = imageUrl.split("?")[0].toLowerCase()
  if (path.endsWith(".png")) return "image/png"
  if (path.endsWith(".webp")) return "image/webp"
  if (path.endsWith(".gif")) return "image/gif"
  return "image/jpeg"
}

export default (() => {
  const Head: QuartzComponent = ({ cfg, fileData, externalResources }: QuartzComponentProps) => {
    const titleSuffix = cfg.pageTitleSuffix ?? ""
    const title =
      (fileData.frontmatter?.title ?? i18n(cfg.locale).propertyDefaults.title) + titleSuffix
    const socialDescription =
      typeof fileData.frontmatter?.socialDescription === "string"
        ? fileData.frontmatter.socialDescription.trim()
        : ""
    const description =
      socialDescription ||
      fileData.description?.trim() ||
      i18n(cfg.locale).propertyDefaults.description
    const { css, js } = externalResources

    const url = new URL(`https://${cfg.baseUrl ?? "example.com"}`)
    const path = url.pathname as FullSlug
    const baseDir = fileData.slug === "404" ? path : pathToRoot(fileData.slug!)

    const iconPath = joinSegments(baseDir, "static/icon.png")
    const baseUrl = cfg.baseUrl ?? "wiki-92c.pages.dev"
    const ogImagePath = socialImageUrl(baseUrl, fileData.frontmatter?.socialImage)
    const defaultOgImage = `https://${baseUrl}/static/og.jpg`
    const canonicalUrl = absolutePageUrl(baseUrl, fileData.slug)
    const ogType = fileData.slug === "index" ? "website" : "article"

    return (
      <head>
        <title>{title}</title>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content={ogType} />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:image" content={ogImagePath} />
        <meta property="og:image:type" content={imageMimeType(ogImagePath)} />
        {ogImagePath === defaultOgImage && (
          <>
            <meta property="og:image:width" content="1200" />
            <meta property="og:image:height" content="630" />
          </>
        )}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        <meta name="twitter:image" content={ogImagePath} />
        <link rel="icon" href={iconPath} />
        <link rel="canonical" href={canonicalUrl} />
        <meta name="description" content={description} />
        <meta name="generator" content="Quartz" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" />
        {css.map((href) => (
          <link key={href} href={href} rel="stylesheet" type="text/css" spa-preserve />
        ))}
        {js
          .filter((resource) => resource.loadTime === "beforeDOMReady")
          .map((res) => JSResourceToScriptElement(res, true))}
      </head>
    )
  }

  return Head
}) satisfies QuartzComponentConstructor
