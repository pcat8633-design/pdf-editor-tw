#!/usr/bin/env python3
# v4 index.html 產生器：原創 SVG 圖示 + PDF-XChange v11 版面結構（分頁/群組/工具順序）
# 不複製原廠圖示/程式碼/商標；圖示皆為本專案原創簡單線條圖。
import re, sys

# ---------- 原創圖示（24x24，stroke=currentColor） ----------
def P(d, extra=''): return f'<path d="{d}" {extra}/>'
def C(cx,cy,r,extra=''): return f'<circle cx="{cx}" cy="{cy}" r="{r}" {extra}/>'
def R(x,y,w,h,rx=1,extra=''): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" {extra}/>'
DOC = P('M6 3h8l4 4v14H6z') + P('M14 3v4h4')
ICONS = {
 'app': P('M5 2h9l5 5v15H5z') + P('M14 2v5h5') + '<path d="M5 22V7h14v15" fill="var(--accent)" opacity=".18" stroke="none"/>' + P('M8.5 16.5l4-6 1.6 1.2-4 6-2.2.6z'),
 'open': P('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3z') + P('M3 10h18l-1.6 9H4.6z'),
 'newtab': DOC + P('M12 11v6M9 14h6'),
 'save': P('M5 3h11l3 3v15H5z') + P('M8 3v5h7V3') + R(8,14,8,7,0),
 'saveopt': P('M5 3h11l3 3v15H5z') + P('M8 3v5h7V3') + P('M9 17l2-2 2 2 2-3'),
 'print': P('M7 8V3h10v5') + R(4,8,16,8,2) + R(7,13,10,8,0) + C(17.5,11,.6,'fill="currentColor"'),
 'props': C(12,12,9) + P('M12 11v6') + C(12,7.6,.8,'fill="currentColor"'),
 'image': R(3,5,18,14,2) + C(8.5,10,1.8) + P('M3 17l5-4 4 3 3-2 6 4'),
 'textdoc': DOC + P('M9 12h6M9 15.5h6'),
 'web': C(12,12,9) + P('M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z'),
 'combine': R(8,8,12,12,1) + P('M16 8V4H4v12h4'),
 'portfolio': R(3,7,18,13,2) + P('M9 7V5a3 3 0 0 1 3-3v0a3 3 0 0 1 3 3v2M3 13h18'),
 'office': R(5,3,14,18,1) + P('M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4'),
 'clipboard': R(6,4,12,17,2) + R(9,2,6,4,1) + P('M9 12h6M9 16h4'),
 'scanner': P('M4 17V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10') + R(3,17,18,4,1) + P('M7 13h10'),
 'markdown': R(2,5,20,14,2) + P('M5 16V9l3 3 3-3v7M15 9v7M12.5 13.5L15 16l2.5-2.5'),
 'update': P('M20 12a8 8 0 1 1-2.3-5.6') + P('M20 3v4h-4'),
 'hand': P('M8 12V6a1.5 1.5 0 0 1 3 0v5V4.5a1.5 1.5 0 0 1 3 0V11V5a1.5 1.5 0 0 1 3 0v7V7a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.4L4.6 14a1.6 1.6 0 0 1 2.6-1.7L8 13.5'),
 'select': P('M6 3l13 9-7.5 1L9 20z'),
 'textsel': P('M9 5h6M12 5v14M9 19h6') + P('M4 8h3M17 8h3M4 16h3M17 16h3'),
 'zoom': C(10.5,10.5,6.5) + P('M15.5 15.5L21 21M10.5 7.5v6M7.5 10.5h6'),
 'zoomout': C(10.5,10.5,6.5) + P('M15.5 15.5L21 21M7.5 10.5h6'),
 'editobj': R(3,4,14,14,2) + C(7.5,8.5,1.6) + P('M3 15l4.5-3.5L11 14') + P('M14 14l7 4.5-4 .7-1.2 3.3z'),
 'edittext': P('M4 20h16') + P('M6 16l1-4L16.5 2.5a2.1 2.1 0 0 1 3 3L10 15z') + P('M14.5 4.5l3 3'),
 'typewriter': R(3,5,18,12,2) + P('M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 13h8') + P('M5 21h14'),
 'textbox': R(3,5,18,14,1) + P('M8 9h8M12 9v7'),
 'cover': R(3,6,18,12,1) + '<rect x="6" y="10" width="12" height="4" fill="currentColor" stroke="none" opacity=".55"/>',
 'copy': R(9,9,11,11,1) + P('M5 15H4V4h11v1'),
 'hl': P('M4 20h16') + P('M6 16l8.5-9.5 3 3L9 19H6z') + P('M13 8l3 3'),
 'ul': P('M7 4v7a5 5 0 0 0 10 0V4') + P('M5 20h14'),
 'st': P('M17 6c-.8-1.4-2.6-2-5-2-3 0-5 1.6-5 4 0 5.5 10.5 3 10.5 8 0 2.4-2.2 4-5.5 4-2.6 0-4.6-.9-5.5-2.4') + P('M4 12h16'),
 'note': P('M5 3h14v11l-5 5H5z') + P('M19 14h-5v5') + P('M8 8h8M8 11h5'),
 'undo': P('M8 5L4 9l4 4') + P('M4 9h9a6 6 0 0 1 0 12h-3'),
 'redo': P('M16 5l4 4-4 4') + P('M20 9h-9a6 6 0 0 0 0 12h3'),
 'duplicate': R(9,9,11,11,1) + P('M5 15H4V4h11v1') + P('M14.5 12v5M12 14.5h5'),
 'trash': P('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6'),
 'fitw': R(4,4,16,16,1) + P('M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3'),
 'fitp': R(6,3,12,18,1) + P('M9 8l3-3 3 3M9 16l3 3 3-3'),
 'actual': R(4,4,16,16,1) + P('M10 9l2-2v10'),
 'fullscreen': P('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'),
 'twopage': P('M12 5c-2-1.5-5-2-8-2v16c3 0 6 .5 8 2 2-1.5 5-2 8-2V3c-3 0-6 .5-8 2z') + P('M12 5v16'),
 'split': R(3,4,18,16,1) + P('M12 4v16'),
 'loupe': C(10,10,6) + P('M14.5 14.5L20 20'),
 'rulers': R(2,9,20,7,1) + P('M6 9v3M10 9v4M14 9v3M18 9v4'),
 'snapshot': R(3,7,18,13,2) + C(12,13.5,3.5) + P('M8 7l1.5-3h5L16 7'),
 'aloud': P('M4 10v4h3l5 4V6l-5 4z') + P('M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11'),
 'stop': R(6,6,12,12,1),
 'dark': P('M20 14A8.5 8.5 0 1 1 10 4a7 7 0 0 0 10 10z'),
 'scroll': R(6,3,12,18,1) + P('M9 8h6M9 12h6M12 15v4M10 17l2 2 2-2'),
 'layout': R(3,4,18,16,1) + P('M3 9h18M9 9v11'),
 'panzoom': R(3,4,18,14,1) + C(15,13,3.4) + P('M17.5 15.5L21 19M15 11v4M13 13h4'),
 'present': R(3,4,18,12,1) + P('M12 16v3M8 21h8') + C(15,9,1.6,'fill="currentColor"'),
 'search': C(10.5,10.5,6.5) + P('M15.5 15.5L21 21'),
 'spell': P('M5 19L10 5l5 14M6.8 14h6.4') + P('M15 18l2 2 4-4.5'),
 'fonts': P('M5 20L11 4l6 16M7.2 14h7.6') + P('M17 20h4'),
 'alignL': P('M4 4v16') + P('M7 7h11M7 12h7M7 17h10'),
 'alignC': P('M12 3v18') + P('M6 7h12M8 12h8M6.5 17h11'),
 'alignR': P('M20 4v16') + P('M6 7h11M10 12h7M7 17h10'),
 'alignT': P('M4 4h16') + P('M7 7v11M12 7v7M17 7v10'),
 'alignB': P('M4 20h16') + P('M7 6v11M12 10v7M17 7v10'),
 'distH': P('M4 5v14M20 5v14') + R(8,8,3,8,0) + R(14,8,3,8,0),
 'distV': P('M5 4h14M5 20h14') + R(8,8,8,3,0) + R(8,14,8,3,0),
 'rotate': P('M20 12a8 8 0 1 1-2.3-5.6') + P('M20 3v4h-4') + P('M12 9v3l2 2'),
 'flip': P('M12 3v18') + P('M9 7L4 12l5 5z') + P('M15 7l5 5-5 5z'),
 'replaceImg': R(3,5,13,13,2) + C(7,9,1.6) + P('M3 15l4-3 3 2.5') + P('M17 16a4.5 4.5 0 0 1 4 4M21 16v4h-4'),
 'extractImg': R(3,5,14,14,2) + C(7.5,9.5,1.6) + P('M3 16l5-4 4 3') + P('M16 16l5 5M21 16v5h-5'),
 'freehand': P('M3 17c3-8 5-10 7-8s1 6 4 5 3-7 7-8') + P('M3 21h18'),
 'rect': R(4,6,16,12,0),
 'ellipse': '<ellipse cx="12" cy="12" rx="9" ry="6.5"/>',
 'line': P('M5 19L19 5'),
 'arrow': P('M4 20L18 6') + P('M10 5h9v9'),
 'polygon': P('M12 3l8 6-3 10H7L4 9z'),
 'polyline': P('M3 18l6-9 4 5 8-9') + C(3,18,1.2) + C(21,5,1.2),
 'cloud': P('M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17.3 8 4.2 4.2 0 0 1 17 18z'),
 'callout': R(3,4,15,10,2) + P('M8 14l-2 6 7-6') + P('M15 18l6 3'),
 'attach': P('M19 12.5l-7.5 7.5a5 5 0 0 1-7-7L12 5.5a3.3 3.3 0 0 1 4.7 4.7L9.5 17.5a1.7 1.7 0 0 1-2.4-2.4l6-6'),
 'sign': P('M3 17c4 1 5-9 7-9 1.5 0 .5 6 2.5 6S15 8 17 8c1.5 0 1 5 4 5') + P('M3 21h18'),
 'stamp': P('M9 21h6M12 21v-4') + P('M8 17h8l-1-5a3 3 0 1 0-6 0z') + P('M5 21h14'),
 'customStamp': P('M9 21h6M12 21v-4') + P('M8 17h8l-1-5a3 3 0 1 0-6 0z') + P('M18 3v6M15 6h6'),
 'placeholder': R(4,5,16,13,1,'stroke-dasharray="3.5 2.5"') + P('M8 15c2 .5 2.5-4 4-4s1 3 4 2.5'),
 'measureDist': P('M4 20L20 4') + P('M7 14l2 2M11 10l2 2M15 6l2 2') + C(4,20,1.4) + C(20,4,1.4),
 'measurePerim': P('M5 19L10 5l9 6-4 8z') + P('M5 19h10'),
 'measureArea': R(5,5,14,14,0,'stroke-dasharray="4 2.5"') + P('M9 15l3-5 3 5z'),
 'calibrate': C(12,12,8.5) + P('M12 12l4-4') + P('M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3'),
 'annotExport': P('M4 5h13v10H9l-5 4z') + P('M17 15l4 4M21 15v4h-4'),
 'annotImport': P('M4 5h13v10H9l-5 4z') + P('M21 19l-4-4M17 19v-4h4'),
 'link': P('M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.5 1.5') + P('M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.5-1.5'),
 'autoLinks': P('M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.5 1.5') + P('M5 3v4M3 5h4M19 15v4M17 17h4'),
 'copyStyle': P('M5 21l1-4L16.5 6.5a2.1 2.1 0 0 1 3 3L9 20z') + P('M14 9l3 3') + P('M4 21h7'),
 'pasteStyle': R(5,4,14,17,2) + P('M9 10h6M9 14h4') + P('M15 18l4 3'),
 'threads': P('M4 5h13v9H9l-5 4z') + P('M17 9h3v8l-3-2'),
 'voice': R(9,3,6,11,3) + P('M5 11a7 7 0 0 0 14 0M12 18v3'),
 'media': R(3,5,18,14,2) + P('M10 9l6 3.5-6 3.5z'),
 'xfdf': DOC + P('M9 13l6 6M15 13l-6 6'),
 'rotatePage': DOC.replace('M6 3h8l4 4v14H6z','M7 5h7l4 4v12H7z') + P('M3.5 9A7 7 0 0 1 8 4.5M3 4v5h5'),
 'blank': DOC + P('M12 11v6M9 14h6'),
 'delpage': DOC + P('M9.5 12l5 5M14.5 12l-5 5'),
 'moveup': DOC + P('M12 16V9M9 12l3-3 3 3'),
 'movedown': DOC + P('M12 9v7M9 13l3 3 3-3'),
 'merge': R(3,8,10,12,1) + R(11,4,10,12,1) + P('M12 16v4M10 18h4'),
 'insertFrom': DOC + P('M3 12h7M7 9l3 3-3 3'),
 'replacePage': R(4,4,12,16,1) + P('M14 8h5v12h-5') + P('M8 12h5M10.5 9.5L13 12l-2.5 2.5'),
 'extract': C(6,7,2.6) + C(6,17,2.6) + P('M8 8.5L20 19M8 15.5L20 5'),
 'splitPages': R(3,5,8,14,1) + R(13,5,8,14,1) + P('M12 3v3M12 18v3'),
 'crop': P('M6 2v16h16') + P('M2 6h16v16'),
 'resizePages': R(4,4,13,13,1) + P('M17 13l4 4M21 13v4h-4'),
 'background': R(3,5,18,14,1) + '<rect x="6" y="8" width="12" height="8" fill="currentColor" opacity=".3" stroke="none"/>',
 'transition': R(3,6,12,12,1) + R(9,6,12,12,1,'opacity=".45"'),
 'watermark': P('M12 3c3.5 4.2 6 7.6 6 10.5a6 6 0 1 1-12 0C6 10.6 8.5 7.2 12 3z'),
 'headerFooter': DOC + P('M9 8h6M9 18h6'),
 'bookmark': P('M7 3h10v18l-5-4-5 4z'),
 'bookmarkAdd': P('M7 3h10v18l-5-4-5 4z') + P('M12 7v5M9.5 9.5h5'),
 'bookmarkEdit': P('M6 3h9v18l-4.5-3.6L6 21z') + P('M14 15l6-6 2 2-6 6h-2.5z'),
 'bookmarkDel': P('M7 3h10v18l-5-4-5 4z') + P('M10 8l4 4M14 8l-4 4'),
 'toc': P('M9 6h11M9 12h11M9 18h11') + C(4.5,6,1.1,'fill="currentColor"') + C(4.5,12,1.1,'fill="currentColor"') + C(4.5,18,1.1,'fill="currentColor"'),
 'labels': P('M4 4h7l9 9-7 7-9-9z') + C(8,8,1.6),
 'overlay': P('M12 3l9 5-9 5-9-5z') + P('M3 13l9 5 9-5'),
 'fieldText': R(3,7,18,10,1) + P('M7 11v4M7 11h.01M11 15v-4M15 11h3'),
 'fieldCheck': R(4,4,16,16,2) + P('M8 12.5l3 3 5.5-6.5'),
 'fieldDropdown': R(3,7,18,10,1) + P('M15 10.5l2.5 3 2.5-3'),
 'fieldRadio': C(12,12,8.5) + C(12,12,3.2,'fill="currentColor"'),
 'fieldButton': R(3,8,18,8,3) + P('M8 12h8'),
 'autoForm': P('M5 19L16 8') + P('M15 3v4M13 5h4M20 9v4M18 11h4M8 3v3M6.5 4.5h3'),
 'gotoform': R(4,4,16,16,1) + P('M8 9h8M8 13h5') + P('M15 16l2 2 3.5-4'),
 'reset': P('M4 12a8 8 0 1 0 2.3-5.6') + P('M4 3v4h4'),
 'fieldRename': R(3,7,13,10,1) + P('M15 15l5-5 2 2-5 5h-2.5z'),
 'formExport': R(4,4,13,16,1) + P('M8 9h5M8 13h5') + P('M17 15l4 4M21 15v4h-4'),
 'formImport': R(4,4,13,16,1) + P('M8 9h5M8 13h5') + P('M21 19l-4-4M17 19v-4h4'),
 'tabOrder': R(3,4,8,7,1) + R(13,4,8,7,1) + R(3,13,8,7,1) + P('M17 14v6M14.5 17.5L17 20l2.5-2.5'),
 'submit': P('M21 3L10 14M21 3l-7 18-4-7-7-4z'),
 'encrypt': R(5,11,14,10,2) + P('M8 11V8a4 4 0 0 1 8 0v3') + C(12,16,1.8,'fill="currentColor"'),
 'signDigital': P('M6 3h9l3 3v15H6z') + P('M15 3v3h3') + P('M8.5 16c2 .5 2.5-4 4-4s1 3 3.5 2.5'),
 'redact': R(3,6,18,12,0) + '<rect x="6" y="9.5" width="12" height="5" fill="currentColor" stroke="none"/>',
 'applyRedact': R(3,6,18,12,0) + '<rect x="5" y="9" width="14" height="6" fill="currentColor" stroke="none"/>' + P('M8 20l2 2 5-6'),
 'sanitize': P('M6 21l7-13') + P('M13 8l5-4 2 2-5 4z') + P('M5 10v3M3.5 11.5h3M18 13v3M16.5 14.5h3'),
 'flatten': P('M12 3l9 5-9 5-9-5z') + P('M3 13l9 5 9-5') + P('M12 18v3M9.5 19l2.5 2.5L14.5 19'),
 'verifySig': P('M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z') + P('M8.5 12l2.5 2.5 4.5-5'),
 'tsa': C(12,12,8.5) + P('M12 7v5l3.5 2'),
 'a11y': C(12,4.5,2) + P('M4 9.5c2.7.8 5.3 1.2 8 1.2s5.3-.4 8-1.2') + P('M12 10.7V15l-2.5 6M12 15l2.5 6'),
 'ocr': P('M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3') + P('M7 10h10M7 14h6'),
 'imagesToPdf': R(3,5,14,14,2) + C(7.5,9.5,1.6) + P('M3 16l5-4 4 3') + P('M17 15l4 4M21 15v4h-4'),
 'exportDoc': DOC + P('M12 11v6M9.5 14.5L12 17l2.5-2.5'),
 'compare': R(3,4,8,16,1) + R(13,4,8,16,1) + P('M6 9h2M6 13h2M16 9h2M16 13h2'),
 'optimize': C(12,13,8) + P('M12 13l4-4') + P('M9 2.5h6'),
 'pdfa': DOC + P('M9.5 17l2.5-6 2.5 6M10.4 15h3.2'),
 'pdfx': DOC + P('M9.5 11l5 6M14.5 11l-5 6'),
 'preflight': DOC + P('M9 12l2 2 4-4.5') + P('M9 17h6'),
 'grayscale': C(12,12,8.5) + '<path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" opacity=".6"/>',
 'batch': R(3,10,8,10,1) + R(13,10,8,10,1) + R(8,3,8,7,1),
 'nup': R(3,4,18,16,1) + P('M12 4v16M3 12h18'),
 'booklet': P('M12 5c-2-1.5-5-2-8-2v16c3 0 6 .5 8 2 2-1.5 5-2 8-2V3c-3 0-6 .5-8 2z') + P('M12 5v16M6 8h3M15 8h3'),
 'poster': R(3,3,18,18,1) + P('M9 3v18M15 3v18M3 9h18M3 15h18'),
 'console': R(3,5,18,14,2) + P('M7 10l3 2.5L7 15M12.5 15.5H17'),
 'calculator': R(6,3,12,18,2) + R(9,6,6,3.5,0) + P('M9 13h.01M12 13h.01M15 13h.01M9 17h.01M12 17h.01M15 17h.01'),
 'prefs': C(12,12,3.2) + P('M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1'),
 'about': C(12,12,9) + P('M9.5 9.5a2.6 2.6 0 1 1 3.6 2.3c-.8.3-1.1.8-1.1 1.7') + C(12,17,.8,'fill="currentColor"'),
 'macro': P('M5 5h14M5 10h9M5 15h9') + P('M15 14l6 3.5-6 3.5z'),
 'watch': P('M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z') + C(12,13.5,3) + C(12,13.5,1,'fill="currentColor"'),
 'sendto': P('M12 3v12M8 6.5L12 3l4 3.5') + P('M5 13v7h14v-7'),
 'first': P('M6 5v14M18 5l-7 7 7 7'),
 'prev': P('M15 5l-7 7 7 7'),
 'next': P('M9 5l7 7-7 7'),
 'last': P('M18 5v14M6 5l7 7-7 7'),
 'pin': P('M9 4h6l-1 7 3 3H7l3-3z') + P('M12 14v7'),
 'chevD': P('M6 9l6 6 6-6'),
 'chevU': P('M6 15l6-6 6 6'),
 'close': P('M6 6l12 12M18 6L6 18'),
 'back': P('M15 5l-7 7 7 7'),
 'thumbs': R(4,4,7,7,1) + R(13,4,7,7,1) + R(4,13,7,7,1) + R(13,13,7,7,1),
 'layers': P('M12 3l9 5-9 5-9-5z') + P('M3 13l9 5 9-5'),
 'fields': R(3,7,18,10,1) + P('M7 12h6'),
 'propsPane': P('M5 5h14M5 12h14M5 19h14') + C(9,5,2,'fill="var(--panel,#fff)"') + C(15,12,2,'fill="var(--panel,#fff)"') + C(8,19,2,'fill="var(--panel,#fff)"'),
 'exit': P('M14 4h5v16h-5') + P('M3 12h11M10.5 8L14.5 12l-4 4'),
 'recent': C(12,12,8.5) + P('M12 7v5l3.5 2'),
 'email': R(3,5,18,14,2) + P('M3 7l9 6 9-6'),
 'manage': R(4,4,16,16,1) + P('M4 9h16M9 9v11'),
 'margins': R(4,4,16,16,0) + R(8,8,8,8,0,'stroke-dasharray="3 2"'),
 'shape': R(3,10,11,11,0) + '<circle cx="16" cy="8" r="5"/>',
 'textelem': R(4,4,16,16,1) + P('M8 9h8M12 9v8M9.5 17h5'),
 'allcontent': R(3,4,18,16,1) + P('M7 9h6M7 13h10') + C(17,9,2),
 'palette': C(12,12,8.5) + C(8.5,10,1.3,'fill="currentColor"') + C(15.5,10,1.3,'fill="currentColor"') + C(12,15.5,1.3,'fill="currentColor"'),
}

# ---------- Ribbon 結構（v11 分頁/群組順序，工具重新分配） ----------
# item: (kind, name, label, icon, size L/S, tip)  kind: a=data-act t=data-tool p=data-pane(窗格)
def A(n,l,i,s='S',tip=''): return ('a',n,l,i,s,tip)
def T(n,l,i,s='S',tip=''): return ('t',n,l,i,s,tip)
def Pn(n,l,i,s='S',tip=''): return ('p',n,l,i,s,tip)
def SP(main, menu): return ('split', main, menu)
def DR(main, menu): return ('drop', main, menu)

TABS = [
 ('home','首頁',[
  ('工具',[
    T('hand','手形','hand','L','拖曳平移頁面'),
    T('select','選取工具','select','L','選取/移動物件與註解（Shift 可多選）'),
    T('select','編輯註解工具','editobj','L','點選註解編輯（控制點/屬性/右鍵選單）'),
  ]),
  ('快照',[
    DR(T('snapshot','快照','snapshot','S','框選複製圖片'),
       [T('snapshot','框選快照','snapshot'),A('copySel','複製選取文字','copy'),
        A('v3Clipboard','從剪貼簿建立','clipboard')]),
    DR(A('v3Clipboard','剪貼簿','clipboard','S','從剪貼簿圖片/文字建立 PDF'),
       [A('v3Clipboard','從剪貼簿建立 PDF','clipboard'),A('copySel','複製選取文字','copy'),
        T('snapshot','快照到剪貼簿','snapshot')]),
    A('searchReplace','尋找','search','S','Ctrl+F 開啟搜尋窗格'),
  ]),
  ('縮放',[('html','zoomctl')]),
  ('編輯',[
    DR(T('edittext','編輯文字','edittext','L','點文字區塊，原地編輯'),
       [T('edittext','編輯文字','edittext'),T('cover','覆蓋改字','cover'),
        T('text','文字框','textbox'),T('typewriter','打字機','typewriter')]),
    DR(T('editobjects','所有內容','allcontent','L','點選頁面既有內容物件（圖片等）編輯'),
       [T('editobjects','編輯所有內容物件','editobj'),T('select','選擇物件','select'),
        A('extractImages','擷取頁面圖片','extractImg'),A('replaceImage','替換圖片（先選取）','replaceImg')]),
    DR(T('text','文字元件','textelem','L','加入/編輯文字元件'),
       [T('text','文字框','textbox'),T('typewriter','打字機','typewriter'),
        T('edittext','編輯既有文字','edittext'),T('cover','覆蓋改字','cover')]),
    DR(A('image','圖像','image','L','插入圖片到頁面'),
       [A('image','插入圖片','image'),T('editobjects','編輯既有圖片','editobj'),
        A('extractImages','擷取頁面圖片','extractImg'),A('replaceImage','替換圖片（先選取）','replaceImg')]),
    DR(T('rect','形狀','shape','L','繪製形狀註解'),
       [T('rect','矩形','rect'),T('ellipse','橢圓形','ellipse'),T('line','直線','line'),
        T('arrow','箭頭','arrow'),T('polygon','多邊形','polygon'),T('polyline','折線','polyline'),
        T('cloud','雲朵','cloud'),T('freehand','手繪','freehand'),
        T('select','編輯既有形狀註解','select')]),
    DR(T('select','選擇','select','L','選擇物件'),
       [T('select','選擇物件','select'),T('textsel','選取文字','textsel'),
        T('hand','手形','hand'),T('zoomtool','縮放工具','zoom')]),
  ]),
  ('註解',[
    T('typewriter','打字機','typewriter','S'),
    T('highlight','用螢光筆突顯文字','hl','S'),
    T('underline','下底線','ul','S'),
    T('note','便箋','note','S'),
    T('ellipse','橢圓形','ellipse','S'),
    T('arrow','箭頭','arrow','S'),
    T('rect','矩形','rect','S'),
    T('strikethrough','刪除線','st','S'),
  ]),
  ('圖章',[
    DR(T('stamp','圖章','stamp','L','點頁面蓋章（圖章樣式在註解分頁選）'),
       [T('stamp','蓋章','stamp'),A('customStamp','自訂圖章','customStamp'),
        T('placeholder','簽名提示框','placeholder'),A('sign','手寫簽名','sign')]),
  ]),
  ('頁面',[
    A('combine','合併','merge','L','合併多檔建立'),
    DR(A('blank','管理','manage','L','頁面管理'),
       [A('blank','插入空白頁','blank'),A('delpage','刪除本頁','delpage'),
        A('rotate','旋轉本頁','rotatePage'),A('moveup','上移','moveup'),
        A('movedown','下移','movedown'),A('extract','擷取範圍','extract')]),
    A('resizePages','縮放','resizePages','L','調整頁面大小'),
    A('merge','合併頁面','combine','L','插入其他 PDF 頁面合併'),
    DR(A('splitRange','分割頁面','splitPages','L','依範圍分割'),
       [A('splitRange','依範圍分割','splitPages'),A('splitBookmarks','依書籤分割','splitPages')]),
    DR(T('crop','邊距','margins','L','拖曳框選裁切邊距'),
       [T('crop','裁切框選','crop'),A('cropRange','裁切套用範圍','crop')]),
    DR(A('splitRange','分割','splitPages','L','分割文件'),
       [A('splitRange','依範圍分割','splitPages'),A('splitBookmarks','依書籤分割','splitPages'),
        A('extract','擷取範圍','extract')]),
  ]),
  ('傳送',[
    A('createWeb','網頁','web','S','從網頁建立 PDF'),
    A('v3SendTo','傳送到','sendto','S','傳送到/檔案關聯'),
  ]),
 ]),
 ('view','視圖',[
  ('頁面顯示',[
    A('fitP','符合頁面','fitp','L','Ctrl+0'), A('fitW','符合寬度','fitw','L'),
    A('actualSize','實際大小','actual','L','Ctrl+1（100%）'),
    A('zoomIn','放大','zoom','S'), A('zoomOut','縮小','zoomout','S'),
    A('fullscreen','全螢幕','fullscreen','S','F11'),
  ]),
  ('版面',[
    A('twoPage','雙頁檢視','twopage','L'), A('splitView','分割檢視','split','L'),
    A('v3Scroll','連續捲動','scroll','S'), A('v3Present','簡報模式','present','S','雷射筆+計時'),
    A('v3Layout','版面配置','layout','S'),
  ]),
  ('窗格',[
    Pn('outline','書籤','bookmark','S','Ctrl+B'), Pn('thumbs','縮圖','thumbs','S','Ctrl+T'),
    Pn('annots','註解','note','S','Ctrl+M'), Pn('form','表單欄位','fields','S','Ctrl+I'),
    Pn('attach','附件/圖層','attach','S','Ctrl+L 圖層'),
    A('v3PanZoom','平移縮放','panzoom','L','Pan & Zoom 面板'),
  ]),
  ('輔助',[
    A('loupe','放大鏡','loupe','L'), T('snapshot','快照','snapshot','L','框選複製圖片'),
    A('rulers','尺規/格線','rulers','S'), A('dark','深色模式','dark','S'),
  ]),
  ('工作階段',[
    A('v6SessionSave','儲存工作階段','save','L','保存開啟文件/頁面/縮放'),
    A('v6SessionRestore','還原工作階段','recent','S'),
    A('v6SessionManage','管理工作階段','manage','S'),
  ]),
 ]),
 ('comment','註解',[
  ('文字註解',[
    T('typewriter','打字機','typewriter','L'), T('text','文字框','textbox','L'),
    T('callout','引出線','callout','S'), T('note','便利貼','note','S'),
    A('sign','簽名','sign','S'), A('image','插入圖片','image','S'),
  ]),
  ('標記',[
    T('highlight','螢光筆','hl','L'), T('underline','底線','ul','S'),
    T('strikethrough','刪除線','st','S'), T('freehand','手繪','freehand','S'),
    A('hlSel','標記選取文字','hl','S'), A('ulSel','選取文字加底線','ul','S'),
    A('stSel','選取文字加刪除線','st','S'), A('noteSel','對選取文字加註解','note','S'),
    A('copySel','複製選取文字','copy','S'),
  ]),
  ('圖形',[
    T('rect','矩形','rect','S'), T('ellipse','橢圓','ellipse','S'),
    T('line','直線','line','S'), T('arrow','箭頭','arrow','S'),
    T('polygon','多邊形','polygon','S'), T('polyline','折線','polyline','S'),
    T('cloud','雲朵','cloud','S'),
    A('barcode','條碼/QR','rect','S','加入條碼或 QR Code'),
  ]),
  ('圖章',[
    ('html','stampctl'),
    T('stamp','蓋章','stamp','L'), A('customStamp','自訂圖章','customStamp','S'),
    T('placeholder','簽名提示框','placeholder','S'),
  ]),
  ('測量',[
    T('measureDist','距離','measureDist','S'), T('measurePerim','周長','measurePerim','S'),
    T('measureArea','面積','measureArea','S'), A('calibrate','校準比例','calibrate','S'),
  ]),
  ('附件與連結',[
    T('attachann','附件註解','attach','S'), T('link','連結','link','S'),
    A('autoLinks','自動偵測連結','autoLinks','S'),
  ]),
  ('樣式',[
    ('html','stylectl'),
  ]),
  ('管理',[
    A('annotExport','匯出註解','annotExport','S'), A('annotImport','匯入註解','annotImport','S'),
    A('v3XfdfImport','匯入 XFDF','xfdf','S'), A('v3Threads','回覆串/狀態','threads','S'),
    A('v3Voice','語音註解','voice','S'), A('v3Media','多媒體附件','media','S'),
    A('v6AnnotSummary','註解摘要','annotExport','S','產生註解摘要文件'),
  ]),
 ]),
 ('protect','保護',[
  ('簽章',[
    A('signDigital','數位簽章','signDigital','L','數位簽章另存'),
    A('v3VerifySig','簽章驗證','verifySig','S'), A('v3Tsa','時間戳記','tsa','S','TSA'),
    A('sign','手寫簽名','sign','S'),
  ]),
  ('加密',[
    A('encrypt','密碼加密','encrypt','L','密碼加密另存'),
  ]),
  ('遮蔽',[
    T('redact','標記遮蔽','redact','L'), A('applyRedact','套用遮蔽','applyRedact','L','永久移除'),
  ]),
  ('清理',[
    A('sanitize','文件清理','sanitize','L','文件清理另存'),
    A('flattenAll','扁平化','flatten','S','扁平化另存'),
  ]),
 ]),
 ('form','表單',[
  ('建立欄位',[
    T('fieldText','文字欄位','fieldText','L','拖曳放置'), T('fieldCheck','勾選框','fieldCheck','L'),
    T('fieldDropdown','下拉選單','fieldDropdown','S'), T('fieldRadio','單選鈕','fieldRadio','S'),
    T('fieldButton','按鈕','fieldButton','S'),
  ]),
  ('辨識與填寫',[
    A('autoForm','自動辨識表單','autoForm','L'),
    A('gotoform','填寫表單','gotoform','S'), A('resetForm','重設表單','reset','S'),
    A('fieldRename','批次改名','fieldRename','S'),
  ]),
  ('資料',[
    A('formExport','匯出資料','formExport','S'), A('formImport','匯入資料','formImport','S'),
    A('v3FdfExport','FDF 匯出','formExport','S'), A('v3FdfImport','FDF 匯入','formImport','S'),
    ('html','flattenctl'),
  ]),
  ('進階',[
    A('v3TabOrder','Tab 順序','tabOrder','S'), A('v3Submit','表單送出','submit','S'),
  ]),
 ]),
 ('organize','組織',[
  ('頁面',[
    A('rotate','旋轉本頁','rotatePage','L'), A('blank','插入空白頁','blank','L'),
    A('delpage','刪除本頁','delpage','L'),
    A('rotateRange','旋轉範圍','rotate','S'), A('deleteRange','刪除範圍','trash','S'),
    A('moveup','上移','moveup','S'), A('movedown','下移','movedown','S'),
  ]),
  ('插入與擷取',[
    A('merge','合併 PDF','merge','L'), A('extract','擷取範圍','extract','L'),
    A('insertFrom','插入其他檔案頁面','insertFrom','S'), A('replacePage','取代本頁','replacePage','S'),
    A('splitRange','依範圍分割','splitPages','S'), A('splitBookmarks','依書籤分割','splitPages','S'),
  ]),
  ('裁切與版面',[
    T('crop','裁切框選','crop','L'),
    A('cropRange','裁切套用範圍','crop','S'), A('resizePages','調整頁面大小','resizePages','S'),
    A('background','頁面背景','background','S'), A('transition','頁面轉場','transition','S'),
    A('v3Overlay','重疊頁面','overlay','S'),
  ]),
  ('浮水印與頁首頁尾',[
    A('watermark','浮水印','watermark','L'), A('headerFooter','頁首頁尾/頁碼','headerFooter','L'),
    A('v3Labels','頁面標籤','labels','S'),
  ]),
  ('頁面進階',[
    A('v6DupPage','複製頁面','duplicate','L','複製目前頁（含註解）'),
    A('v6ReversePages','反轉頁序','moveup','S'),
    A('v6SwapPages','交換頁面','movedown','S'),
    A('v6Normalize','正規化尺寸','resizePages','S','統一頁面尺寸'),
    A('v6Rasterize','光柵化頁面','image','S','轉成圖片頁'),
    A('v6FindDup','找重複頁','search','S'),
    A('v6Margins','設定邊距','margins','S'),
    A('v6Enhance','掃描增強','snapshot','S','對比增強光柵化'),
  ]),
 ]),
 ('convert','轉換',[
  ('建立 PDF',[
    SP(A('createImages','從圖片建立','image','L'),
       [A('createImages','從圖片建立','image'),A('createText','從文字建立','textdoc'),
        A('createWeb','從網頁建立','web'),A('v3Office','從 Office 建立','office'),
        A('v3Clipboard','從剪貼簿建立','clipboard'),A('v3Scanner','從掃描器建立','scanner'),
        A('v3Markdown','Markdown 轉 PDF','markdown'),A('combine','合併多檔建立','combine'),
        A('portfolio','作品集（附件包）','portfolio')]),
    A('imagesToPdf','圖片轉 PDF','imagesToPdf','S'),
  ]),
  ('OCR',[
    A('ocr','OCR 本頁','ocr','L'), A('ocrRange','OCR 範圍/全部','ocr','S'),
  ]),
  ('匯出',[
    SP(A('exportImages','匯出圖片','exportDoc','L'),
       [A('exportImages','圖片 PNG/JPG','image'),A('exportText','文字 TXT','textdoc'),
        A('exportDocx','Word','exportDoc'),A('exportXlsx','Excel','exportDoc'),
        A('exportCsv','CSV','exportDoc'),A('exportPptx','PowerPoint','exportDoc'),
        A('exportHtml','HTML','web')]),
  ]),
  ('印刷與最佳化',[
    A('v3PdfA','轉 PDF/A','pdfa','S'), A('v3PdfX','轉 PDF/X','pdfx','S'),
    A('v3Preflight','印刷預檢','preflight','S'), A('v3Grayscale','灰階轉換','grayscale','S'),
    A('optimizeInfo','最佳化資訊','optimize','S'), A('saveOptimized','最佳化另存','saveopt','S'),
  ]),
 ]),
 ('share','分享',[
  ('傳送',[
    A('v3SendTo','傳送到/檔案關聯','sendto','L'),
    A('save','另存新檔','save','S','Ctrl+S'),
  ]),
  ('自動化',[
    A('v3Watch','監看資料夾','watch','L'), A('batch','批次處理','batch','L'),
  ]),
  ('拼版列印',[
    A('printNup','多頁合一 N-up','nup','S'), A('printBooklet','小冊子拼版','booklet','S'),
    A('printPoster','海報分割','poster','S'),
  ]),
 ]),
 ('review','重新檢視',[
  ('比對',[
    A('compare','文件比對','compare','L'),
  ]),
  ('校對',[
    A('spell','拼字檢查','spell','L','英文'), A('searchReplace','搜尋與取代','search','S'),
    A('fonts','字型清單','fonts','S'),
  ]),
  ('註解',[
    Pn('annots','註解清單','note','L','Ctrl+M'),
    A('annotExport','匯出註解','annotExport','S'), A('v3Threads','回覆串/狀態','threads','S'),
  ]),
  ('工具',[
    A('calculator','計算機','calculator','S'), A('jsConsole','JavaScript 主控台','console','S'),
    A('v3Macro','巨集','macro','S'),
  ]),
 ]),
 ('access','輔助功能',[
  ('檢查',[
    A('v3A11y','無障礙檢查','a11y','L'),
  ]),
  ('朗讀',[
    A('readAloud','朗讀本頁','aloud','L'), A('readStop','停止朗讀','stop','S'),
  ]),
 ]),
 ('bookmarks','書籤',[
  ('書籤',[
    A('addBookmark','新增書籤','bookmarkAdd','L'), A('renameBookmark','書籤改名','bookmarkEdit','S'),
    A('deleteBookmark','刪除書籤','bookmarkDel','S'),
    Pn('outline','書籤窗格','bookmark','S','Ctrl+B'),
  ]),
  ('批次工具',[
    A('v6BmFromHeadings','由標題產生','toc','L','依頁面大字標題自動建書籤'),
    A('v6BmEveryN','每 N 頁','bookmarkAdd','S'),
    A('v6BmFindReplace','尋找取代','search','S'),
    A('v6BmPrefixSuffix','加前後綴','bookmarkEdit','S'),
    A('v6BmCase','大小寫','textelem','S'),
    A('v6BmPageNums','加頁碼','labels','S'),
    A('v6BmSort','排序','moveup','S'),
    A('v6BmExpand','展開/收合','chevD','S'),
    A('v6BmZoomAction','縮放/動作','zoom','S','目的地縮放或開啟網址'),
    A('v6BmExport','匯出書籤','annotExport','S'),
    A('v6BmImport','匯入書籤','annotImport','S'),
    A('v6BmValidate','驗證書籤','verifySig','S'),
    A('v6BmCleanup','清理書籤','trash','S','去重複/刪層級/全刪'),
  ]),
  ('目錄',[
    A('v3Toc','建立目錄頁','toc','L'),
  ]),
 ]),
 ('help','幫助',[
  ('說明',[
    A('about','關於/功能對照','about','L'), A('v3Update','檢查更新','update','S'),
    A('v3CliHelp','命令列說明','console','S'),
  ]),
  ('設定',[
    A('prefs','偏好設定','prefs','L','Ctrl+K'), A('props','文件屬性','props','S','Ctrl+D'),
    A('v3Layout','版面配置','layout','S'),
  ]),
 ]),
]

CTX_TABS = [
 ('handtool','手工具',[
  ('工具',[
    T('hand','手形','hand','L'), T('select','選取工具','select','L'),
    T('textsel','選取文字','textsel','L'), T('zoomtool','縮放','zoom','L'),
  ]),
  ('編輯',[
    A('undo','復原','undo','S'), A('redo','重做','redo','S'),
    A('duplicate','複製','duplicate','S'), A('delann','刪除','trash','S'),
  ]),
 ]),
 ('format','格式',[
  ('樣式',[('html','fmtctl'),
    A('copyStyle','複製樣式','copyStyle','S'), A('pasteStyle','套用樣式','pasteStyle','S')]),
  ('物件',[
    A('duplicate','複製','duplicate','S'), A('delann','刪除','trash','S'),
    A('rotateAnn','旋轉 15°','rotate','S'), A('flipAnn','翻轉','flip','S'),
    A('replaceImage','替換圖片','replaceImg','S'), A('extractImages','擷取頁面圖片','extractImg','S'),
  ]),
  ('對齊',[
    A('alignLeft','靠左','alignL','S'), A('alignCenter','置中','alignC','S'),
    A('alignRight','靠右','alignR','S'), A('alignTop','靠上','alignT','S'),
    A('alignBottom','靠下','alignB','S'),
  ]),
  ('均分',[
    A('distH','水平均分','distH','S'), A('distV','垂直均分','distV','S'),
  ]),
 ]),
]

# ---------- HTML 產生 ----------
def icon(name, cls='ic'):
    return f'<svg class="{cls}" aria-hidden="true"><use href="#i-{name}"/></svg>'

BTN_IDS = {'twoPage':'btn-twopage','splitView':'btn-split','loupe':'btn-loupe',
           'rulers':'btn-rulers','dark':'btn-dark','v3Scroll':'btn-scroll'}
_used_ids=set()
def btn(item, extra_cls=''):
    kind, name, label, ic, size, tip = item
    attr = {'a': f'data-act="{name}"', 't': f'data-tool="{name}"', 'p': f'data-pane="{name}"'}[kind]
    cls = ('rb-lg' if size == 'L' else 'rb-sm') + (' tool' if kind == 't' else '') + extra_cls
    title = tip or label
    if kind == 't' and name == 'select': cls += ' active'
    idattr=''
    if kind=='a' and name in BTN_IDS and name not in _used_ids:
        _used_ids.add(name); idattr=f' id="{BTN_IDS[name]}"'
    return (f'<button class="{cls}"{idattr} {attr} title="{title}">{icon(ic)}'
            f'<span class="rb-label">{label}</span></button>')

HTML_CTL = {
 'stampctl': '<label class="rb-ctl">圖章<select id="opt-stamp"><option>已核准</option><option>已審閱</option>'
             '<option>機密</option><option>作廢</option><option value="__date__">日期章</option>'
             '<option value="__dyn__">動態章（姓名+日期）</option></select></label>',
 'stylectl': '<div class="rb-ctl-grid">'
             '<label>顏色<input type="color" id="opt-color" value="#d32f2f"></label>'
             '<label>字級<input type="number" id="opt-size" value="16" min="6" max="96"></label>'
             '<label>線寬<input type="number" id="opt-linewidth" value="2" min="1" max="20"></label>'
             '<label>不透明度<input type="range" id="opt-opacity" min="10" max="100" value="100"></label></div>',
 'flattenctl': '<label class="rb-ctl rb-check"><input type="checkbox" id="opt-flatten">另存時壓平表單</label>',
 'zoomctl': '<div class="zoom-ctl">'
            '<div class="zoom-row"><button class="zoom-btn" data-act="zoomOut" title="縮小">−</button>'
            '<select id="home-zoom" title="縮放比例">'
            '<option value="25">25%</option><option value="50">50%</option><option value="75">75%</option>'
            '<option value="100">100%</option><option value="125">125%</option><option value="150">150%</option>'
            '<option value="200">200%</option><option value="300">300%</option><option value="400">400%</option></select>'
            '<button class="zoom-btn" data-act="zoomIn" title="放大">＋</button></div>'
            '<div class="zoom-row zoom-icons">'
            '<button data-act="actualSize" title="實際大小（Ctrl+1）">' + '<svg class="ic ic-sm"><use href="#i-actual"/></svg></button>'
            '<button data-act="fitP" title="符合頁面（Ctrl+0）">' + '<svg class="ic ic-sm"><use href="#i-fitp"/></svg></button>'
            '<button data-act="fitW" title="符合寬度">' + '<svg class="ic ic-sm"><use href="#i-fitw"/></svg></button>'
            '<button data-act="rotate" title="旋轉本頁">' + '<svg class="ic ic-sm"><use href="#i-rotatePage"/></svg></button>'
            '<button data-act="twoPage" title="雙頁檢視">' + '<svg class="ic ic-sm"><use href="#i-twopage"/></svg></button>'
            '<button data-act="v3Scroll" title="連續捲動">' + '<svg class="ic ic-sm"><use href="#i-scroll"/></svg></button>'
            '</div></div>',
 'fmtctl': '<div class="rb-ctl-grid">'
           '<label>顏色<input type="color" id="fmt-color" value="#d32f2f"></label>'
           '<label>字級<input type="number" id="fmt-size" value="16" min="6" max="96"></label>'
           '<label>線寬<input type="number" id="fmt-linewidth" value="2" min="1" max="20"></label>'
           '<label>不透明度<input type="range" id="fmt-opacity" min="10" max="100" value="100"></label></div>',
}

def menu_item(m):
    kind, name, label, ic, size, tip = m
    attr = {'a': f'data-act="{name}"', 't': f'data-tool="{name}"', 'p': f'data-pane="{name}"'}[kind]
    cls = 'split-item' + (' tool' if kind == 't' else '')
    return (f'<button class="{cls}" {attr} title="{tip or label}">'
            f'{icon(ic,"ic ic-sm")}<span>{label}</span></button>')

def render_item(item):
    if item[0] == 'html': return HTML_CTL[item[1]]
    if item[0] in ('split', 'drop'):
        main, menu = item[1], item[2]
        items = ''.join(menu_item(m) for m in menu)
        small = ' split-sm' if main[4] == 'S' else ''
        return (f'<div class="split{small}">{btn(main)}'
                f'<button class="split-arrow" title="{main[2]}：更多選項" aria-haspopup="true">'
                f'{icon("chevD","ic ic-xs")}</button>'
                f'<div class="split-menu" hidden>{items}</div></div>')
    return btn(item)

def render_panel(tab):
    tid, label, groups = tab
    gs = []
    for glabel, items in groups:
        # 小按鈕三顆一欄堆疊；大按鈕獨立欄
        cols, buf = [], []
        def flush():
            if buf: cols.append('<div class="rb-col">' + ''.join(buf) + '</div>'); buf.clear()
        for it in items:
            if it[0] == 'html':
                flush(); cols.append(render_item(it))
            elif it[0] in ('split', 'drop'):
                flush(); cols.append(render_item(it))
            elif it[4] == 'L':
                flush(); cols.append(render_item(it))
            else:
                buf.append(render_item(it))
                if len(buf) == 3: flush()
        flush()
        gs.append(f'<div class="group"><div class="group-body">{"".join(cols)}</div>'
                  f'<div class="glabel">{glabel}</div></div>')
    return f'<div class="panel" data-panel="{tid}">{"".join(gs)}</div>'

def qa_btn(act, label, ic, tip):
    return f'<button class="qa-btn" data-act="{act}" title="{tip}">{icon(ic,"ic ic-sm")}<span class="sr">{label}</span></button>'

def build():
    sprite = ''.join(f'<symbol id="i-{k}" viewBox="0 0 24 24">{v}</symbol>' for k, v in ICONS.items())
    ACCESS = {'home':'H','view':'V','comment':'C','protect':'P','form':'F','organize':'O',
              'convert':'C','share':'S','review':'R','access':'A','bookmarks':'','help':'H'}
    tab_btns = ['<button class="tab tab-file" data-tab="file" data-access="F" title="檔案（F）：開啟後台選單">檔案（F）</button>']
    for tid, label, _ in TABS:
        ak = ACCESS.get(tid, '')
        disp = f'{label}（{ak}）' if ak else label
        tab_btns.append(f'<button class="tab{" active" if tid=="home" else ""}" data-tab="{tid}"'
                        f' data-access="{ak}" title="{disp}">{disp}</button>')
    for tid, label, _ in CTX_TABS:
        tab_btns.append(f'<button class="tab ctx" data-tab="{tid}" hidden>{label}</button>')
    panels = ''.join(render_panel(t) for t in TABS)
    panels = panels.replace('<div class="panel" data-panel="home">',
                            '<div class="panel active" data-panel="home">', 1)
    panels += ''.join(render_panel(t) for t in CTX_TABS)

    rail = [
        ('outline','書籤','bookmark','書籤窗格（Ctrl+B）'),
        ('thumbs','縮圖','thumbs','縮圖窗格（Ctrl+T）'),
        ('annots','註解','note','註解窗格（Ctrl+M）'),
        ('attach','附件','attach','附件窗格'),
        ('search','搜尋','search','搜尋窗格（Ctrl+F）'),
        ('attach','圖層','layers','圖層（Ctrl+L）'),
        ('form','表單欄位','fields','表單欄位窗格（Ctrl+I）'),
        ('ocr','OCR','ocr','OCR 結果窗格'),
        ('compare','比對','compare','比對結果窗格'),
        ('signatures','簽章','signDigital','簽章窗格'),
        ('destinations','目的地','bookmark','目的地窗格'),
        ('content','內容','allcontent','內容窗格（頁面物件）'),
        ('stamps','圖章','stamp','圖章調色盤'),
        ('styles','樣式','palette','註解樣式調色盤'),
        ('history','歷史','recent','瀏覽歷史窗格'),
        ('links','連結','link','連結窗格'),
    ]
    rail_html = ''.join(
        f'<button data-side="{s}"{" class=\"active\"" if s=="thumbs" and lbl=="縮圖" else ""} title="{tip}">'
        f'{icon(ic,"ic ic-rail")}<span>{lbl}</span></button>' for s, lbl, ic, tip in rail)

    html = f'''<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:">
<title>繁中 PDF 編輯器 v6</title>
<link rel="stylesheet" href="styles.css">
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>{sprite}</defs></svg>

<header id="ribbon">
  <div id="titlebar">
    <span id="appicon" title="繁中 PDF 編輯器 v6"><span id="appname" class="sr">繁中 PDF 編輯器 v6</span>{icon('app','ic ic-app')}</span>
    <div id="quick-access" aria-label="快速存取工具列">
      {qa_btn('open','開啟','open','開啟（Ctrl+O）')}
      {qa_btn('save','另存新檔','save','另存新檔（Ctrl+S）')}
      {qa_btn('saveOptimized','最佳化另存','saveopt','最佳化另存')}
      {qa_btn('print','列印','print','列印（Ctrl+P）')}
      {qa_btn('v3SendTo','傳送','email','傳送到/檔案關聯')}
      {qa_btn('undo','復原','undo','復原（Ctrl+Z）')}
      {qa_btn('redo','重做','redo','重做（Ctrl+Y）')}
      {qa_btn('prev','上一頁','back','上一頁（PageUp）')}
      {qa_btn('next','下一頁','next','下一頁（PageDown）')}
    </div>
    <span id="docname"></span>
    <div id="quick-launch">
      <input id="ql-input" type="text" placeholder="快速啟動 (Ctrl+.)" autocomplete="off" title="快速啟動（Ctrl+.）：輸入命令名稱搜尋並執行">
      <div id="ql-list" hidden></div>
    </div>
    <button class="qa-btn" data-act="prefs" title="偏好設定（Ctrl+K）">{icon('prefs','ic ic-sm')}<span class="sr">偏好設定</span></button>
    <button class="qa-btn" data-act="v3Layout" title="版面配置">{icon('layout','ic ic-sm')}<span class="sr">版面配置</span></button>
    <span id="win-controls" aria-hidden="true"></span>
  </div>
  <div id="tabs" role="tablist">
    {''.join(tab_btns)}
    <span class="tab-tools">
      <button id="ribbon-find" class="tab-tool" title="尋找（Ctrl+F）">{icon('search','ic ic-xs')}<span>尋找（F）...</span></button>
      <button id="ribbon-search" class="tab-tool" data-act="searchReplace" title="搜尋（開啟搜尋窗格）">{icon('search','ic ic-xs')}<span>搜尋（O）...</span></button>
    </span>
    <button id="ribbon-collapse" title="收合/展開功能區（連點分頁也可以）">{icon('chevU','ic ic-xs')}</button>
  </div>
  {panels}
</header>

<div id="doctab-bar">
  <div id="doctabs"></div>
  <button id="doctab-new" data-act="openTab" title="在新分頁開啟 PDF">{icon('newtab','ic ic-sm')}</button>
</div>

<div id="main">
  <aside id="sidebar">
    <div id="side-rail">
      <div id="side-tabs">{rail_html}</div>
      <div id="side-tabs2" hidden></div>
      <div id="doc-options">
        <button id="rail-props" title="屬性窗格">{icon('propsPane','ic ic-rail')}<span>屬性</span></button>
        <button data-act="v3PanZoom" title="平移縮放面板">{icon('panzoom','ic ic-rail')}<span>平移縮放</span></button>
      </div>
    </div>
    <div id="side-body">
      <div id="pane-head">
        <span id="pane-title">縮圖</span>
        <span class="pane-head-btns">
          <button id="pane-pin" title="釘選窗格">{icon('pin','ic ic-xs')}</button>
          <button id="pane-close" title="關閉窗格（只留圖示列）">{icon('close','ic ic-xs')}</button>
        </span>
      </div>
      <div id="side-thumbs" class="side-pane active"></div>
      <div id="side-outline" class="side-pane"><p class="hint pad">開啟 PDF 後顯示書籤。</p></div>
      <div id="side-search" class="side-pane">
        <div class="pad">
          <input id="search-input" type="text" placeholder="關鍵字，Enter 搜尋">
          <div class="row wrap">
            <label><input type="checkbox" id="search-case"> 區分大小寫</label>
            <label><input type="checkbox" id="search-word"> 全字</label>
            <label><input type="checkbox" id="search-regex"> 正則</label>
          </div>
          <input id="replace-input" type="text" placeholder="取代成（搜尋取代用）">
          <div class="row">
            <button id="btn-replace-one">取代一處</button>
            <button id="btn-replace-all">全部取代</button>
          </div>
          <div id="search-status" class="hint"></div>
        </div>
        <div id="search-results"></div>
      </div>
      <div id="side-annots" class="side-pane">
        <div class="pad row"><button id="btn-annots-txt">匯出註解清單 TXT</button></div>
        <div id="annot-list"></div>
      </div>
      <div id="side-form" class="side-pane"><p class="hint pad">開啟 PDF 後列出表單欄位。</p></div>
      <div id="side-ocr" class="side-pane">
        <div class="pad">
          <div class="hint">OCR 結果（繁體中文+英文，離線辨識）。辨識後另存，文字層會寫進 PDF 可搜尋。</div>
          <textarea id="ocr-text" rows="14" placeholder="尚無 OCR 結果"></textarea>
          <div class="row"><button id="btn-ocr-copy">複製 OCR 文字</button></div>
        </div>
      </div>
      <div id="side-compare" class="side-pane">
        <div class="pad row"><button id="btn-compare-export">匯出比對報告</button></div>
        <div id="compare-results"><p class="hint pad">用「校閱 → 文件比對」選擇另一份 PDF。</p></div>
      </div>
      <div id="side-signatures" class="side-pane"><div class="pad" id="sig-pane-body"><p class="hint">開啟 PDF 後列出簽章欄位。</p></div></div>
      <div id="side-destinations" class="side-pane"><div class="pad" id="dest-pane-body"><p class="hint">開啟 PDF 後列出目的地。</p></div></div>
      <div id="side-content" class="side-pane"><div class="pad" id="content-pane-body"><p class="hint">開啟 PDF 後列出本頁物件。</p></div></div>
      <div id="side-stamps" class="side-pane"><div class="pad" id="stamps-pane-body"><p class="hint">圖章調色盤。</p></div></div>
      <div id="side-styles" class="side-pane"><div class="pad" id="styles-pane-body"><p class="hint">註解樣式調色盤。</p></div></div>
      <div id="side-history" class="side-pane"><div class="pad" id="history-pane-body"><p class="hint">尚無瀏覽歷史。</p></div></div>
      <div id="side-links" class="side-pane"><div class="pad" id="links-pane-body"><p class="hint">開啟 PDF 後列出連結。</p></div></div>
      <div id="side-attach" class="side-pane">
        <div class="pad">
          <h4>附件</h4><div id="attach-list"><p class="hint">無附件</p></div>
          <button id="btn-add-attach">＋ 加入附件檔案</button>
          <h4 id="layer-head">圖層（OCG）</h4><div id="layer-list"><p class="hint">開啟 PDF 後檢查。</p></div>
        </div>
      </div>
    </div>
    <div id="side-resize" title="拖曳調整窗格寬度"></div>
  </aside>

  <section id="viewer-wrap">
    <div id="welcome">
      <div class="welcome-head">{icon('app','ic ic-welcome')}
        <div><h1>繁中 PDF 編輯器 v6</h1>
        <p>完全離線、不需登入。把 PDF 拖到這裡，或從下方開啟/建立。</p></div>
      </div>
      <div class="welcome-actions">
        <button data-act="open" class="welcome-card">{icon('open','ic ic-lg')}<span>開啟 PDF</span><small>Ctrl+O</small></button>
        <button data-act="createImages" class="welcome-card">{icon('image','ic ic-lg')}<span>從圖片建立</span><small>多圖各一頁</small></button>
        <button data-act="createText" class="welcome-card">{icon('textdoc','ic ic-lg')}<span>從文字建立</span><small>貼上文字排版</small></button>
        <button data-act="combine" class="welcome-card">{icon('combine','ic ic-lg')}<span>合併多檔建立</span><small>PDF/圖片/文字</small></button>
        <button data-act="v3Office" class="welcome-card">{icon('office','ic ic-lg')}<span>從 Office 建立</span><small>Word/Excel/PPT</small></button>
      </div>
      <div id="welcome-recent"></div>
      <p class="hint">v6：書籤批次工具、頁面進階操作（複製/反轉/交換/正規化/光柵化/找重複頁）、專用窗格（簽章/目的地/內容/圖章/樣式/歷史/連結）與工作階段；介面依 wang 實際畫面對齊，圖示為原創重繪。</p>
    </div>
    <div id="viewer" hidden>
      <div id="page-holder">
        <canvas id="page-canvas"></canvas>
        <canvas id="overlay"></canvas>
        <div id="search-layer"></div>
        <div id="loupe" hidden><canvas id="loupe-canvas" width="260" height="260"></canvas></div>
      </div>
      <div id="page-holder2" hidden>
        <canvas id="page-canvas2"></canvas>
        <div class="pnum2" id="pnum2"></div>
      </div>
    </div>
  </section>

  <aside id="props" hidden>
    <div id="props-resize" title="拖曳調整寬度"></div>
    <div id="props-head"><span>屬性</span>
      <button id="props-close" title="關閉屬性窗格">{icon('close','ic ic-xs')}</button></div>
    <div id="props-body"><p class="hint">選取一個註解或欄位來編輯屬性。</p></div>
  </aside>
</div>

<footer id="statusbar">
  <span class="sb-group" id="sb-nav">
    <button id="btn-first" class="sb-btn" title="第一頁">{icon('first','ic ic-xs')}</button>
    <button data-act="prev" class="sb-btn" title="上一頁（PageUp）">{icon('prev','ic ic-xs')}</button>
    <span class="sb-page">第 <input id="page-input" type="number" min="1" value="1"> / <span id="page-total">0</span> 頁</span>
    <button data-act="next" class="sb-btn" title="下一頁（PageDown）">{icon('next','ic ic-xs')}</button>
    <button id="btn-last" class="sb-btn" title="最後一頁">{icon('last','ic ic-xs')}</button>
  </span>
  <span class="sep"></span>
  <span class="sb-group" id="sb-zoom">
    <button data-act="zoomOut" class="sb-btn" title="縮小">{icon('zoomout','ic ic-xs')}</button>
    <input id="zoom-slider" type="range" min="10" max="400" value="100" title="縮放滑桿">
    <button data-act="zoomIn" class="sb-btn" title="放大">{icon('zoom','ic ic-xs')}</button>
    <span id="zoom-label">100%</span>
    <button data-act="fitW" class="sb-btn sb-text" title="符合寬度">符合寬度</button>
    <button data-act="fitP" class="sb-btn sb-text" title="符合頁面（Ctrl+0）">符合頁面</button>
    <button data-act="actualSize" class="sb-btn sb-text" title="實際大小（Ctrl+1）">實際大小</button>
  </span>
  <span class="sep"></span>
  <span class="sb-group" id="sb-view">
    <button data-act="v3Scroll" class="sb-btn" title="連續捲動">{icon('scroll','ic ic-xs')}</button>
    <button data-act="twoPage" class="sb-btn" title="雙頁檢視">{icon('twopage','ic ic-xs')}</button>
    <button data-act="splitView" class="sb-btn" title="分割檢視">{icon('split','ic ic-xs')}</button>
  </span>
  <span id="tool-label"></span>
  <span id="status-msg"></span>
</footer>

<div id="backstage" hidden>
  <nav id="bs-nav">
    <button id="bs-back" title="返回（Esc）">{icon('back','ic ic-sm')}<span>返回</span></button>
    <button class="bs-item active" data-bs="recent">{icon('recent','ic ic-sm')}<span>最近</span></button>
    <button class="bs-item" data-act="open">{icon('open','ic ic-sm')}<span>開啟</span></button>
    <button class="bs-item" data-act="openTab">{icon('newtab','ic ic-sm')}<span>新分頁開啟</span></button>
    <div class="bs-sep"></div>
    <button class="bs-item" data-bs="create">{icon('blank','ic ic-sm')}<span>新建</span></button>
    <button class="bs-item" data-act="combine">{icon('combine','ic ic-sm')}<span>合併建立</span></button>
    <div class="bs-sep"></div>
    <button class="bs-item" data-act="save">{icon('save','ic ic-sm')}<span>另存新檔</span></button>
    <button class="bs-item" data-act="saveOptimized">{icon('saveopt','ic ic-sm')}<span>最佳化另存</span></button>
    <button class="bs-item" data-act="print">{icon('print','ic ic-sm')}<span>列印</span></button>
    <div class="bs-sep"></div>
    <button class="bs-item" data-act="props">{icon('props','ic ic-sm')}<span>文件屬性</span></button>
    <button class="bs-item" data-act="prefs">{icon('prefs','ic ic-sm')}<span>偏好設定</span></button>
    <button class="bs-item" data-act="about">{icon('about','ic ic-sm')}<span>關於</span></button>
    <div class="bs-sep"></div>
    <button class="bs-item" id="bs-exit">{icon('exit','ic ic-sm')}<span>結束</span></button>
  </nav>
  <div id="bs-content">
    <div class="bs-page active" data-bs-page="recent">
      <h2>最近開啟的檔案</h2>
      <label class="bs-recent-select">快速選擇 <select id="recent-select"><option value="">（無）</option></select></label>
      <div id="bs-recent-list"></div>
    </div>
    <div class="bs-page" data-bs-page="create">
      <h2>新建 PDF</h2>
      <div class="welcome-actions">
        <button data-act="createImages" class="welcome-card">{icon('image','ic ic-lg')}<span>從圖片</span></button>
        <button data-act="createText" class="welcome-card">{icon('textdoc','ic ic-lg')}<span>從文字</span></button>
        <button data-act="createWeb" class="welcome-card">{icon('web','ic ic-lg')}<span>從網頁</span></button>
        <button data-act="v3Office" class="welcome-card">{icon('office','ic ic-lg')}<span>從 Office</span></button>
        <button data-act="v3Clipboard" class="welcome-card">{icon('clipboard','ic ic-lg')}<span>從剪貼簿</span></button>
        <button data-act="v3Scanner" class="welcome-card">{icon('scanner','ic ic-lg')}<span>從掃描器</span></button>
        <button data-act="v3Markdown" class="welcome-card">{icon('markdown','ic ic-lg')}<span>Markdown 轉 PDF</span></button>
        <button data-act="portfolio" class="welcome-card">{icon('portfolio','ic ic-lg')}<span>作品集（附件包）</span></button>
      </div>
    </div>
  </div>
</div>

<div id="ctx-menu" hidden></div>

<div id="modal-back" hidden>
  <div id="modal">
    <h3 id="modal-title"></h3>
    <div id="modal-body"></div>
    <div id="modal-btns">
      <button id="modal-cancel">取消</button>
      <button id="modal-ok" class="primary">確定</button>
    </div>
  </div>
</div>
<div id="progress-back" hidden>
  <div id="progress-box">
    <h3 id="progress-title">處理中…</h3>
    <div id="progress-bar"><div id="progress-fill"></div></div>
    <div id="progress-msg" class="hint"></div>
    <button id="progress-cancel">取消</button>
  </div>
</div>

<script src="../../node_modules/@cantoo/pdf-lib/dist/pdf-lib.min.js"></script>
<script src="../../node_modules/@cantoo/fontkit/dist/fontkit.umd.min.js"></script>
<script src="../../node_modules/jszip/dist/jszip.min.js"></script>
<script src="../../node_modules/qrcode-generator/dist/qrcode.js"></script>
<script src="../content-rewrite.js"></script>
<script src="../barcode.js"></script>
<script src="../engine.js"></script>
<script src="../export-core.js"></script>
<script src="../core2.js"></script>
<script src="../core3.js"></script>
<script src="../v6-core.js"></script>
<script type="module" src="app.js"></script>
<script type="module" src="app3.js"></script>
<script type="module" src="textedit.js"></script>
<script type="module" src="v6.js"></script>
<script src="ux.js"></script>
<script src="shell.js"></script>
</body>
</html>
'''
    return html

if __name__ == '__main__':
    html = build()
    # 盤點驗證：v3.2 全部 data-act / data-tool / id 必須存在
    old = open('/tmp/v40-index.html', encoding='utf-8').read()
    for attr in ('data-act', 'data-tool', 'id'):
        old_set = set(re.findall(attr + r'="([^"]+)"', old))
        new_set = set(re.findall(attr + r'="([^"]+)"', html))
        missing = (old_set - new_set) - ({'qa-find'} if attr == 'id' else set())  # v4.1: qa-find 改名 ribbon-find
        print(attr, 'v4.0 unique', len(old_set), 'v4 unique', len(new_set),
              'missing', sorted(missing), 'added', sorted(new_set - old_set))
        if missing: sys.exit('MISSING ' + attr)
    open(sys.argv[1], 'w', encoding='utf-8').write(html)
    print('written', sys.argv[1], len(html))
