"""Auto-tagging heuristics for GATE DA, CS, and General Aptitude questions."""

from __future__ import annotations

import re

# Order matters when scores tie; domain-specific patterns receive weighted points.
DA_RULES: list[tuple[str, list[tuple[str, str, int]]]] = [
    (
        "Probability & Statistics",
        [
            (r"\b(random variable|pdf|pmf|cdf|distribution|gaussian|normal distribution|poisson|binomial|bernoulli|exponential|uniform|chi-square|t-distribution|beta|gamma)\b", "Probability Distributions", 4),
            (r"\b(bayes|conditional probability|independent events|posterior|prior|likelihood|joint probability|marginal)\b", "Conditional Probability & Bayes", 4),
            (r"\b(expectation|expected value|variance|covariance|correlation|standard deviation|moment generating|chebyshev|markov inequality|central limit|law of large numbers)\b", "Expectation, Variance & Limit Theorems", 4),
            (r"\b(hypothesis test|p-value|confidence interval|estimator|unbiased|maximum likelihood|mle|z-test|t-test|chi-squared|anova|sample mean|sample variance)\b", "Statistical Inference & Estimation", 4),
            (r"\b(probability|die|dice|coin|urn|cards|permutation|combination|outcomes|event)\b", "Basic Probability & Combinatorics", 2),
        ],
    ),
    (
        "Linear Algebra",
        [
            (r"\b(eigenvalue|eigenvector|characteristic polynomial|diagonalizable|spectral)\b", "Eigenvalues & Eigenvectors", 4),
            (r"\b(singular value|svd|pseudoinverse|low-rank|frobenius|projection|orthogonal|orthonormal|gram-schmidt|qr decomposition|cholesky|lu decomposition)\b", "Matrix Decompositions & Projections", 4),
            (r"\b(vector space|subspace|null space|nullspace|column space|row space|basis|dimension|linearly independent|span|rank-nullity)\b", "Vector Spaces & Rank", 4),
            (r"\b(matrix|matrices|determinant|invertible|inverse|transpose|symmetric|positive definite|positive semi-definite|skew-symmetric|trace|linear system|ax\s*=\s*b|bx\s*=\s*0)\b", "Matrices, Determinants & Linear Systems", 3),
        ],
    ),
    (
        "Calculus & Optimization",
        [
            (r"\b(taylor|maclaurin|derivative|differentiable|partial derivative|gradient|hessian|jacobian|directional derivative|chain rule)\b", "Differentiation & Gradients", 4),
            (r"\b(limit|continuous|continuity|l'hopital|saddle point|local minimum|local maximum|global minimum|maxima|minima|extrema|stationary point)\b", "Limits, Continuity & Extrema", 4),
            (r"\b(integral|integration|definite integral|area under|riemann)\b", "Integral Calculus", 4),
            (r"\b(convex|concave|lagrangian|lagrange multiplier|kkt|gradient descent|learning rate|step size|optimization|minimize|maximize|objective function|feasible)\b", "Convexity & Optimization", 4),
        ],
    ),
    (
        "Machine Learning",
        [
            (r"\b(regression|linear regression|ridge|lasso|least squares|r-squared|ordinary least squares|ols|logistic regression|sigmoid|softmax)\b", "Linear & Logistic Regression", 4),
            (r"\b(svm|support vector|kernel|hinge loss|margin|hyperplane|slack variable)\b", "Support Vector Machines & Kernels", 4),
            (r"\b(decision tree|gini|entropy|information gain|random forest|bagging|boosting|adaboost|gradient boosting|xgboost)\b", "Decision Trees & Ensembles", 4),
            (r"\b(k-means|k means|clustering|hierarchical clustering|dendrogram|silhouette|pca|principal component|dimensionality reduction|lda|gaussian mixture|expectation maximization)\b", "Unsupervised Learning & PCA", 4),
            (r"\b(neural network|perceptron|mlp|backpropagation|activation|relu|cnn|convolutional|batch norm|dropout|epoch|cross-entropy)\b", "Neural Networks", 4),
            (r"\b(bias-variance|overfitting|underfitting|cross-validation|roc|auc|precision|recall|f1|confusion matrix|knn|k-nearest|naive bayes|regularization|supervised|unsupervised|classification|training set|test error)\b", "ML Concepts, Evaluation & Generalization", 3),
        ],
    ),
    (
        "Artificial Intelligence",
        [
            (r"\b(a\*|heuristic|admissible|consistent|bfs|dfs|iterative deepening|uniform cost|best-first|beam search|informed search|uninformed search|state space)\b", "Search Algorithms & Heuristics", 4),
            (r"\b(minimax|alpha-beta|game tree|adversarial|ply|pruning)\b", "Adversarial Search & Game Playing", 4),
            (r"\b(propositional logic|first-order logic|fol|modus ponens|resolution|unification|cnf|satisfiable|tautology|entails|quantifier|predicate|predicates|mortal|∀|∃)\b", "Logic & Knowledge Representation", 4),
            (r"\b(bayesian network|markov decision|mdp|belief network|d-separation|conditional independence|factor graph|variable elimination|reinforcement learning|bellman|q-learning)\b", "Probabilistic Reasoning & MDPs", 4),
        ],
    ),
    (
        "Database Management & Warehousing",
        [
            (r"(?:\bSQL\b|\bSELECT\b|\bFROM\b.{0,40}\bWHERE\b|\bGROUP BY\b|\bHAVING\b|\b(?:INNER|LEFT|RIGHT|FULL|NATURAL|OUTER)?\s*JOIN\b|\b(?:relational algebra|tuple relational|relational calculus|cartesian product|natural join)\b)", "SQL & Relational Algebra", 4),
            (r"\b(functional dependency|candidate key|primary key|superkey|bcnf|3nf|2nf|1nf|normalization|lossless|dependency preserving|er diagram)\b", "Schema Design & Normalization", 4),
            (r"\b(b\+? tree|b-tree|indexing|clustered index|database|tuple|attribute|schema|transaction|acid|serializability|warehouse|olap|star schema|snowflake schema|dimension table|fact table|data warehouse)\b", "DBMS, Indexing & Data Warehousing", 4),
        ],
    ),
    (
        "Programming, Data Structures & Algorithms",
        [
            (r"\b(def |python|append|list|dict|tuple|print\(|lambda|slice|recursion|recursive|time complexity|big-o|asymptotic|recurrence|master theorem)\b", "Python Programming & Complexity", 4),
            (r"\b(binary tree|binary search tree|bst|avl|heap|min-heap|max-heap|priority queue|trie|stack|queue|linked list|hash table|hashing|collision)\b", "Data Structures (Trees, Heaps, Hashing)", 4),
            (r"\b(quicksort|quick sort|mergesort|merge sort|insertion sort|heapsort|counting sort|binary search|divide and conquer|dynamic programming|greedy|mst|minimum spanning tree|kruskal|prim|dijkstra|bellman-ford|floyd|topological|shortest path|graph|vertex|vertices|edge|dag|dfs|bfs|connected component)\b", "Algorithms & Graph Theory", 4),
        ],
    ),
]

CS_RULES: list[tuple[str, list[tuple[str, str, int]]]] = [
    (
        "Digital Logic",
        [
            (r"\b(flip-flop|k-map|karnaugh|boolean|minterm|multiplexer|mux|decoder|encoder|adder|2's complement|twos complement|ieee 754|logic gate|nand|nor|sequential|combinational)\b", "Combinational & Sequential Circuits", 4),
        ],
    ),
    (
        "Computer Organization & Architecture",
        [
            (r"\b(pipeline|hazard|stall|cpi|cache|set associative|direct mapped|tlb|virtual memory|page table|address bus|word-addressable|byte-addressable|dma|interrupt|micro-operation|instruction format|alu)\b", "Pipelining, Memory Hierarchy & ISA", 4),
        ],
    ),
    (
        "Theory of Computation",
        [
            (r"\b(dfa|nfa|finite automata|regular expression|regular language|pumping lemma|cfg|context-free|pda|pushdown|turing machine|decidable|undecidable|recursively enumerable|halting)\b", "Automata, Grammars & Computability", 4),
        ],
    ),
    (
        "Compiler Design",
        [
            (r"\b(lexical|parser|ll\(1\)|lr\(1\)|lalr|slr|sdts|syntax directed|first\(|follow\(|static single assignment|ssa|three-address|liveness|register allocation)\b", "Parsing & Code Optimization", 4),
        ],
    ),
    (
        "Operating Systems",
        [
            (r"\b(process|thread|semaphore|mutex|deadlock|critical section|banker|cpu scheduling|round-robin|sjf|srtf|page fault|lru|fifo|c-look|disk scheduling|fork\(\)|inode)\b", "Processes, Synchronization & Memory", 4),
        ],
    ),
    (
        "Computer Networks",
        [
            (r"\b(tcp|udp|ip|ipv4|cidr|subnet|mtu|fragment|router|arp|dns|http|smtp|ftp|stop-and-wait|sliding window|go-back-n|crc|csma|ethernet|token bucket|congestion|digital signature)\b", "Protocols, Routing & Transport", 4),
        ],
    ),
    (
        "Discrete Mathematics",
        [
            (r"\b(equivalence relation|partial order|poset|hasse|group|abelian|isomorphic|chromatic|planar graph|eulerian|hamiltonian|proposition|quantifier)\b", "Discrete Structures & Graph Theory", 4),
        ],
    ),
]

SHARED_ECEE_RULES: list[tuple[str, list[tuple[str, str, int]]]] = [
    (
        "Engineering Mathematics",
        [
            (r"\b(differential equation|ode|pde|laplace transform|cauchy|residue|contour integral|analytic function|taylor series|laurent|vector calculus|divergence|curl|stokes|green's theorem|eigenvalue|eigenvector|matrix|determinant|random variable|probability density|poisson|gaussian|markov)\b", "Differential Equations, Complex Analysis & Linear Algebra", 4),
        ],
    ),
    (
        "Network Theory",
        [
            (r"\b(thevenin|norton|superposition|maximum power|two-port|z-parameter|y-parameter|abcd parameter|h-parameter|kcl|kvl|nodal|mesh|resonance|rlc|quality factor|bandwidth|transient|steady state|laplace|star-delta|coupled inductor)\b", "Circuits, Two-Port Networks & Transients", 4),
        ],
    ),
    (
        "Signals & Systems",
        [
            (r"\b(lti|convolution|impulse response|fourier series|fourier transform|dtft|dft|fft|z-transform|region of convergence|roc|sampling theorem|nyquist rate|aliasing|causal|bibo stable|parseval|hilbert)\b", "LTI Systems, Transforms & Sampling", 4),
        ],
    ),
    (
        "Control Systems",
        [
            (r"\b(transfer function|open-loop|closed-loop|routh|hurwitz|root locus|bode|nyquist plot|phase margin|gain margin|crossover frequency|pid|lead compensator|lag compensator|state-space|state space|controllability|observability|steady-state error)\b", "Stability, Frequency Response & State Space", 4),
        ],
    ),
    (
        "Analog & Digital Circuits",
        [
            (r"\b(op-amp|opamp|operational amplifier|inverting|non-inverting|schmitt trigger|current mirror|differential amplifier|common mode|cmrr|mosfet|bjt|ce amplifier|oscillator|wien bridge|zener|rectifier|clamper|clipper|slew rate)\b", "Op-Amps, BJT/MOSFET Amplifiers & Analog Circuits", 4),
            (r"\b(flip-flop|jk|d-flip|t-flip|k-map|karnaugh|multiplexer|mux|decoder|counter|ripple counter|synchronous counter|fsm|state machine|cmos|adc|dac|flash adc|successive approximation|logic gate|minterm|boolean)\b", "Digital Logic & Data Converters", 4),
        ],
    ),
    (
        "Electromagnetics",
        [
            (r"\b(maxwell|poynting|transmission line|characteristic impedance|vswr|reflection coefficient|smith chart|quarter-wave|waveguide|rectangular waveguide|te10|tm|cutoff frequency|dipole|antenna|radiation resistance|skin depth|plane wave|gauss's law|ampere)\b", "Transmission Lines, Waveguides & EM Waves", 4),
        ],
    ),
]

EC_RULES: list[tuple[str, list[tuple[str, str, int]]]] = [
    (
        "Electronic Devices",
        [
            (r"\b(p-n junction|pn junction|fermi level|depletion region|built-in potential|drift|diffusion|recombination|hall effect|mos capacitor|flat-band|threshold voltage|channel length modulation|pinch-off|early effect|solar cell|photodiode|led|bandgap)\b", "Semiconductor Physics, PN Junctions & MOSFETs", 4),
        ],
    ),
    (
        "Communications",
        [
            (r"\b(amplitude modulation|am|fm|frequency modulation|phase modulation|ssb|dsb|superheterodyne|pcm|quantization|bpsk|qpsk|qam|ook|matched filter|bit error|ber|snr|psd|power spectral density|autocorrelation|white gaussian|awgn|shannon|channel capacity|entropy|huffman|inter-symbol interference|isi)\b", "Analog/Digital Modulation, Random Processes & Information Theory", 4),
        ],
    ),
    *SHARED_ECEE_RULES,
]

EE_RULES: list[tuple[str, list[tuple[str, str, int]]]] = [
    (
        "Electrical Machines",
        [
            (r"\b(transformer|core loss|copper loss|open circuit test|short circuit test|auto-transformer|autotransformer|induction motor|slip|squirrel cage|synchronous generator|synchronous motor|alternator|salient pole|armature reaction|dc shunt|dc series|dc motor|back emf|torque-speed|v/f control)\b", "Transformers, Induction, Synchronous & DC Machines", 4),
        ],
    ),
    (
        "Power Systems",
        [
            (r"\b(per-unit|y-bus|load flow|gauss-seidel|newton-raphson|swing equation|equal area|transient stability|symmetrical components|sequence network|single line to ground|lg fault|double line|line-to-line|short circuit mva|economic dispatch|penalty factor|corona|ferranti|relay|circuit breaker)\b", "Load Flow, Fault Analysis & Stability", 4),
        ],
    ),
    (
        "Power Electronics",
        [
            (r"\b(thyristor|scr|triac|igbt|buck converter|boost converter|buck-boost|chopper|duty cycle|firing angle|controlled rectifier|freewheeling|half-bridge|full-bridge|inverter|pwm|total harmonic distortion|thd|commutation|snubber)\b", "Converters, Rectifiers & Inverters", 4),
        ],
    ),
    (
        "Electrical & Electronic Measurements",
        [
            (r"\b(wheatstone|kelvin|maxwell bridge|schering|anderson bridge|hay bridge|wattmeter|two-wattmeter|pmmc|moving iron|energy meter|cro|lissajous|instrument transformer|q-meter|limiting error|gauge factor|strain gauge)\b", "Bridges, Instruments & Error Analysis", 4),
        ],
    ),
    *SHARED_ECEE_RULES,
]


def tag_question(
    paper: str,
    section: str,
    text: str,
    options_text: str = "",
) -> tuple[str, str]:
    """Return an auto-tagged (subject, topic) tuple for a question."""
    sec_upper = section.upper().strip()
    combined = f"{text}\n{options_text}".lower()

    if sec_upper == "GA":
        if re.search(
            r"(::|\b(?:synonym|synonyms|antonym|antonyms|analogy|grammatically|grammar|sentence|sentences|word|words|meaning|phrase|passage|inferred|author|blank|vowel|verb|noun|tense|preposition|opposite|most similar)\b)",
            combined,
            flags=re.IGNORECASE,
        ):
            return ("General Aptitude", "Verbal Aptitude")
        if any(
            k in combined
            for k in (
                "cube",
                "mirror",
                "fold",
                "puzzle",
                "rotation",
                "figure",
                "shaded",
                "seating",
                "direction",
                "blood relation",
                "code",
            )
        ):
            return ("General Aptitude", "Spatial & Analytical Aptitude")
        return ("General Aptitude", "Quantitative Aptitude")

    p_upper = paper.upper()
    if p_upper == "DA":
        rules = DA_RULES
    elif p_upper == "EC":
        rules = EC_RULES
    elif p_upper == "EE":
        rules = EE_RULES
    else:
        rules = CS_RULES + DA_RULES

    best_subject = ""
    best_topic = "General Concepts"
    best_score = 0

    for subject, patterns in rules:
        subject_score = 0
        top_topic = "Core Concepts"
        top_topic_score = -1

        for pattern, topic_name, weight in patterns:
            # Allow case-sensitive uppercase SQL matching where specified
            flags = 0 if "SELECT" in pattern else re.IGNORECASE
            target = f"{text}\n{options_text}" if flags == 0 else combined
            matches = re.findall(pattern, target, flags=flags)
            if matches:
                pts = len(matches) * weight
                subject_score += pts
                if pts > top_topic_score:
                    top_topic_score = pts
                    top_topic = topic_name

        if subject_score > best_score:
            best_score = subject_score
            best_subject = subject
            best_topic = top_topic

    if best_score == 0:
        p_upper = paper.upper()
        if p_upper == "DA":
            return ("Probability & Statistics", "Quantitative & General Modeling")
        if p_upper == "EC":
            return ("Electronic Devices", "General Electronics & Comm.")
        if p_upper == "EE":
            return ("Power Systems", "General Electrical Engineering")
        return ("Programming, Data Structures & Algorithms", "General CS")

    return (best_subject, best_topic)
