import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export interface ReleaseNotesMarkdownProps {
  children: string;
}

const ReleaseNotesMarkdown: React.FC<ReleaseNotesMarkdownProps> = ({
  children,
}) => <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>;

ReleaseNotesMarkdown.displayName = 'ReleaseNotesMarkdown';

export default ReleaseNotesMarkdown;
