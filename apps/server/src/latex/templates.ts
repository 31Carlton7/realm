import type { LatexTemplate } from "@realm/contracts";

/**
 * The papers "New LaTeX document" starts from. Written for Realm and free to use with no terms; each
 * compiles with Tectonic using only packages from its bundle. `title` is TeX already escaped. The
 * placeholders say what goes there, and none names a real person.
 */
export function latexTemplate(template: LatexTemplate, title: string): Record<string, string> {
  switch (template) {
    case "blank": return { "main.tex": blank(title) };
    case "homework": return { "main.tex": homework(title) };
    case "paper": return { "main.tex": paper(title), "refs.bib": REFS };
    case "lab": return { "main.tex": lab(title) };
    case "letter": return { "main.tex": LETTER };
    case "slides": return { "main.tex": slides(title) };
  }
}

const blank = (title: string) => `\\documentclass{article}

\\title{${title}}
\\author{Your name}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Introduction}

Start writing here.

\\section{Next section}

\\end{document}
`;

const homework = (title: string) => `\\documentclass[11pt]{article}
\\usepackage{amsmath,amssymb}
\\usepackage[margin=1in]{geometry}

\\title{${title}}
\\author{Your name}
\\date{\\today}

\\begin{document}
\\maketitle

\\section*{Problem 1}

Solve $y' = -ky$ with $y(0) = y_0$ and $k > 0$.

\\paragraph{Solution.}
Separating the variables gives
\\begin{equation}
  \\frac{dy}{y} = -k\\,dt,
\\end{equation}
so $\\ln y = -kt + C$, and the starting value fixes $C$:
\\begin{equation}
  y(t) = y_0 e^{-kt}.
\\end{equation}

\\section*{Problem 2}

Write the next problem here.

\\paragraph{Solution.}
Write its solution here.

\\end{document}
`;

const paper = (title: string) => `\\documentclass[11pt]{article}
\\usepackage{amsmath}
\\usepackage[margin=1in]{geometry}

\\title{${title}}
\\author{Your name}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
Say in a few sentences what the paper asks, what it does, and what it finds.
\\end{abstract}

\\section{Introduction}

Set out the question and why it matters. Cite the works you build on, like the guide to
\\LaTeX{} itself~\\cite{latexguide}.

\\section{Method}

Describe what you did, so that someone else could do it again.

\\begin{table}[h]
  \\centering
  \\begin{tabular}{lrr}
    \\hline
    Trial & Input & Output \\\\
    \\hline
    1 & 1.0 & 2.1 \\\\
    2 & 2.0 & 3.9 \\\\
    \\hline
  \\end{tabular}
  \\caption{What each trial measured.}
  \\label{tab:trials}
\\end{table}

\\section{Results}

Table~\\ref{tab:trials} lists the trials. State what they show.

\\section{Conclusion}

Say what the results mean, and what is left to do. Packages for more are on CTAN~\\cite{ctan}.

\\bibliographystyle{plain}
\\bibliography{refs}

\\end{document}
`;

const REFS = `@manual{latexguide,
  title        = {{\\LaTeXe} for authors},
  organization = {The {\\LaTeX} Project},
  key          = {LaTeX},
  year         = {2020}
}

@misc{ctan,
  title        = {The Comprehensive {\\TeX} Archive Network},
  howpublished = {\\texttt{https://ctan.org}},
  key          = {CTAN}
}
`;

const lab = (title: string) => `\\documentclass[11pt]{article}
\\usepackage{amsmath}
\\usepackage[margin=1in]{geometry}

\\title{${title}}
\\author{Your name}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Aim}

State what the experiment sets out to measure.

\\section{Methods}

List the equipment and the steps, in the order you took them.

\\section{Data}

\\begin{table}[h]
  \\centering
  \\begin{tabular}{rr}
    \\hline
    Time (s) & Reading \\\\
    \\hline
    0 & 0.00 \\\\
    10 & 0.00 \\\\
    20 & 0.00 \\\\
    \\hline
  \\end{tabular}
  \\caption{The readings, every ten seconds.}
  \\label{tab:readings}
\\end{table}

\\section{Results}

Work from the readings in Table~\\ref{tab:readings} to the result, for example the mean
\\begin{equation}
  \\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_i .
\\end{equation}

\\section{Discussion}

Compare the result with what you expected, and name the largest source of error.

\\end{document}
`;

const LETTER = `\\documentclass[11pt]{letter}
\\usepackage[margin=1in]{geometry}

\\signature{Your name}
\\address{Your street \\\\ Your city}
\\date{\\today}

\\begin{document}

\\begin{letter}{Their name \\\\ Their street \\\\ Their city}

\\opening{Dear reader,}

Say why you are writing in the first sentence. Keep the rest to what they need to know or do,
one idea to a paragraph.

End with what happens next.

\\closing{Kind regards,}

\\end{letter}

\\end{document}
`;

const slides = (title: string) => `\\documentclass{beamer}

\\title{${title}}
\\author{Your name}
\\date{\\today}

\\begin{document}

\\begin{frame}
  \\titlepage
\\end{frame}

\\section{The question}

\\begin{frame}{The question}
  One idea a slide, said in the title.
  \\begin{itemize}
    \\item What is asked
    \\item Why it matters
  \\end{itemize}
\\end{frame}

\\section{The answer}

\\begin{frame}{The answer}
  \\begin{equation*}
    E = \\sum_{i=1}^{n} x_i
  \\end{equation*}
\\end{frame}

\\end{document}
`;
