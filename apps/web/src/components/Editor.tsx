import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import { AlignCenter, AlignLeft, AlignRight, Bold, ChevronDown, Highlighter, Italic, Link2, List, ListOrdered,
  Quote, Redo2, RemoveFormatting, Underline, Undo2, type LucideIcon } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { usePopover } from './MailUI';

export function EditorField({ editorRef }: { editorRef: RefObject<Editor | null> }) {
  const alignment = usePopover();
  const link = usePopover();
  const [href, setHref] = useState('');
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false }, heading: { levels: [1,2,3] } }),
      Highlight, TextAlign.configure({ types: ['heading','paragraph'] }),
    ],
    editorProps: { attributes: { role: 'textbox', 'aria-label': 'Email body', 'aria-multiline': 'true', class: 'email-copy' } },
    shouldRerenderOnTransaction: true,
    onCreate: ({ editor }) => { editorRef.current = editor; },
    onDestroy: () => { editorRef.current = null; },
  });
  if (!editor) return null;
  function tool(Icon: LucideIcon, label: string, run: () => void, selected?: boolean) {
    return <button type="button" title={label} aria-label={label} aria-pressed={selected}
      onMouseDown={e => e.preventDefault()} onClick={run}><Icon /></button>;
  }
  const chain = () => editor.chain().focus();
  function applyLink() {
    if (!href.trim()) chain().extendMarkRange('link').unsetLink().run();
    else {
      const url = /^(https?:\/\/|mailto:)/i.test(href) ? href : 'https://' + href;
      if (editor.state.selection.empty && !editor.isActive('link')) {
        chain().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run();
      } else chain().extendMarkRange('link').setLink({ href: url }).run();
    }
    link.setOpen(false);
  }
  return <div className="compose-editor">
    {editor.isEmpty && <button type="button" className="editor-prompt" tabIndex={-1}
      onClick={() => editor.commands.focus()}>Type Your Reply...</button>}
    <div className="editor-tools" role="toolbar" aria-label="Formatting">
      {tool(Undo2,'Undo', () => chain().undo().run())}
      {tool(Redo2,'Redo', () => chain().redo().run())}
      <i />
      <label className="font-type">Tt <ChevronDown />
        <select aria-label="Text style" value={editor.getAttributes('heading').level ?? '0'} onChange={e => {
          const level = Number(e.target.value) as 1 | 2 | 3;
          if (level) chain().setHeading({ level }).run();
          else chain().setParagraph().run();
        }}>
          <option value="0">Normal text</option><option value="1">Heading 1</option>
          <option value="2">Heading 2</option><option value="3">Heading 3</option>
        </select>
      </label>
      <i />
      {tool(Bold,'Bold', () => chain().toggleBold().run(), editor.isActive('bold'))}
      {tool(Italic,'Italic', () => chain().toggleItalic().run(), editor.isActive('italic'))}
      {tool(Underline,'Underline', () => chain().toggleUnderline().run(), editor.isActive('underline'))}
      {tool(Highlighter,'Highlight', () => chain().toggleHighlight().run(), editor.isActive('highlight'))}
      <i />
      <div className="pop-anchor" ref={alignment.ref}>
        {tool(AlignLeft,'Text alignment', () => alignment.setOpen(!alignment.open))}
        {alignment.open && <div className="mail-popover align-options">
          {([['left',AlignLeft],['center',AlignCenter],['right',AlignRight]] as const).map(([direction, Icon]) =>
            <button key={direction} type="button" aria-label={'Align ' + direction} onClick={() => {
              chain().setTextAlign(direction).run(); alignment.setOpen(false);
            }}><Icon /></button>)}
        </div>}
      </div>
      {tool(ListOrdered,'Numbered list', () => chain().toggleOrderedList().run(), editor.isActive('orderedList'))}
      {tool(List,'Bulleted list', () => chain().toggleBulletList().run(), editor.isActive('bulletList'))}
      {tool(Quote,'Quote', () => chain().toggleBlockquote().run(), editor.isActive('blockquote'))}
      <i />
      <div className="pop-anchor" ref={link.ref}>
        {tool(Link2,'Insert link', () => { setHref(editor.getAttributes('link').href ?? ''); link.setOpen(!link.open); }, editor.isActive('link'))}
        {link.open && <div className="mail-popover editor-link">
          <input aria-label="Link address" autoFocus placeholder="https://" value={href} onChange={e => setHref(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyLink(); } }} />
          <button type="button" onClick={applyLink}>{href ? 'Apply' : 'Remove'}</button>
        </div>}
      </div>
      {tool(RemoveFormatting,'Clear formatting', () => chain().unsetAllMarks().clearNodes().run())}
    </div>
    <EditorContent editor={editor} className="editor-area" />
  </div>;
}
