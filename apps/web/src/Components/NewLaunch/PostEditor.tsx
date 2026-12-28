import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import clsx from 'clsx';
import { Bold, Italic, List, Underline as UnderlineIcon, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    content: string;
    onChange: (html: string, text: string) => void;
    placeholder?: string;
    maxLength?: number;
    className?: string;
}

type Mark = 'bold' | 'italic' | 'underline';

const TOOLBAR_BUTTONS: Array<{ mark: Mark; icon: LucideIcon; titleKey: string }> = [
    { mark: 'bold',      icon: Bold,          titleKey: 'editor.bold' },
    { mark: 'italic',    icon: Italic,        titleKey: 'editor.italic' },
    { mark: 'underline', icon: UnderlineIcon, titleKey: 'editor.underline' },
];

const toolBtn = (active: boolean) => clsx(
    'grid size-7 place-items-center rounded-md transition-colors',
    active ? 'bg-carbon-900 text-carbon-0' : 'text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900',
);

export default function PostEditor({ content, onChange, placeholder, maxLength, className }: Props) {
    const { t } = useTranslation();
    const editor = useEditor({
        extensions: [
            StarterKit,
            Underline,
            Link.configure({ openOnClick: false }),
        ],
        content,
        editorProps: {
            attributes: {
                class: clsx(
                    'min-h-[140px] max-h-[360px] overflow-y-auto outline-none text-sm leading-relaxed text-carbon-900 px-3.5 py-3',
                    'placeholder:text-carbon-500 focus:outline-none scrollbar-custom'
                ),
            },
        },
        onUpdate({ editor }) {
            onChange(editor.getHTML(), editor.getText());
        },
    });

    if (!editor) return null;

    const textLength = editor.getText().length;
    const overLimit  = maxLength !== undefined && textLength > maxLength;

    return (
        <div className={clsx('flex flex-col gap-1.5', className)}>
            <div className={clsx(
                'overflow-hidden rounded-xl border bg-card transition-colors',
                overLimit ? 'border-error' : 'border-carbon-200 focus-within:border-carbon-300 focus-within:ring-2 focus-within:ring-pulse-500/15'
            )}>
                {/* Toolbar */}
                <div className="flex items-center gap-0.5 border-b border-carbon-100 bg-carbon-50 px-1.5 py-1">
                    {TOOLBAR_BUTTONS.map(({ mark, icon: Icon, titleKey }) => (
                        <button
                            key={mark}
                            type="button"
                            title={t(titleKey)}
                            aria-label={t(titleKey)}
                            aria-pressed={editor.isActive(mark)}
                            onClick={() => {
                                const chain = editor.chain().focus();
                                if (mark === 'bold')      chain.toggleBold().run();
                                if (mark === 'italic')    chain.toggleItalic().run();
                                if (mark === 'underline') chain.toggleUnderline().run();
                            }}
                            className={toolBtn(editor.isActive(mark))}
                        >
                            <Icon size={14} />
                        </button>
                    ))}

                    <div className="mx-1 h-4 w-px bg-carbon-200" />

                    {/* Bullet list */}
                    <button
                        type="button"
                        title={t('editor.bullets')}
                        aria-label={t('editor.bullets')}
                        aria-pressed={editor.isActive('bulletList')}
                        onClick={() => editor.chain().focus().toggleBulletList().run()}
                        className={toolBtn(editor.isActive('bulletList'))}
                    >
                        <List size={14} />
                    </button>
                </div>

                {/* Editor area (placeholder overlaid while empty; no extra tiptap extension needed) */}
                <div className="relative">
                    {editor.isEmpty && (
                        <span aria-hidden className="pointer-events-none absolute start-3.5 top-3 text-sm text-carbon-400">
                            {placeholder ?? 'Write your post…'}
                        </span>
                    )}
                    <EditorContent editor={editor} />
                </div>
            </div>

            {/* Character count */}
            {maxLength !== undefined && (
                <p className={clsx(
                    'text-end text-xs tabular-nums',
                    overLimit ? 'font-medium text-error' : 'text-carbon-500'
                )}>
                    {textLength} / {maxLength}
                </p>
            )}
        </div>
    );
}
