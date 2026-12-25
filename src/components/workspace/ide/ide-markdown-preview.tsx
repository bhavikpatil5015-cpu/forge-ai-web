"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function IdeMarkdownPreview({ content }: { content: string }) {
  return (
    <div className="ide-md-preview">
      <div className="ide-md-body">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) => (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="ide-md-link"
              >
                {children}
              </a>
            ),
            code: ({ className, children, ...props }) => {
              const isBlock = Boolean(className?.includes("language-"));
              if (isBlock) {
                return (
                  <code className={className} {...props}>
                    {children}
                  </code>
                );
              }
              return (
                <code className="ide-md-inline-code" {...props}>
                  {children}
                </code>
              );
            },
            pre: ({ children }) => (
              <pre className="ide-md-code-block">{children}</pre>
            ),
          }}
        >
          {content || "*Empty Markdown file*"}
        </ReactMarkdown>
      </div>
    </div>
  );
}
