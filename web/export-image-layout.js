async () => {
  document.documentElement.style.overflow = 'hidden'
  document.body.style.display = 'flow-root'
  await Promise.all([document.fonts.ready, ...Array.from(document.images, image => image.decode().catch(() => {}))])
  const height = Math.max(108, Math.ceil(document.body.getBoundingClientRect().bottom))
  // Leave room to scroll the final slice to the top without clamping.
  document.body.style.minHeight = (height + window.innerHeight) + 'px'
  return { width: window.innerWidth, height }
}
