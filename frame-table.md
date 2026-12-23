# Library reorder frame times, before (main 18222034e, run 51245837862) vs after (PR e0392bbbe, run 51245841131)

2,000-item Library on the macOS CI runner, three passes of each action. "Longest" is the longest frame from the click on; "after change" counts only frames after the grid changed, which is where the animation runs. Values per pass, then the median.

| action | build | longest frame ms (passes) | frames over 50 ms (passes) | after change: longest ms | after change: over 50 ms | animations |
|---|---|---|---|---|---|---|
| sort-name | before | 833.3 / 754.5 / 998.6 (median 833.3) | 4 / 5 / 5 | 100 / 82.6 / 81.3 | 1 / 2 / 2 | 14 x 0.32 ms |
| sort-name | after | 568.7 / 616.6 / 760.3 (median 616.6) | 5 / 4 / 5 | 66.6 / 20 / 110.9 | 1 / 0 / 1 | 14 x 320 ms |
| sort-modified | before | 1702 / 916.7 / 685.9 (median 916.7) | 4 / 4 / 4 | 71.9 / 82 / 48.8 | 1 / 1 / 0 | 15 x 0.32 ms |
| sort-modified | after | 598.8 / 581.9 / 683.2 (median 598.8) | 3 / 4 / 4 | 47.3 / 33.3 / 33.2 | 0 / 0 / 0 | 14 x 320 ms |
| filter | before | 116.7 / 109.8 / 100.8 (median 109.8) | 3 / 3 / 3 | 83.3 / 102.7 / 81.9 | 2 / 2 / 2 | none |
| filter | after | 70.1 / 66.7 / 66.8 (median 66.8) | 2 / 2 / 3 | 50.9 / 50.1 / 66.8 | 1 / 1 / 2 | none |
| small-move | before | 33.4 / 30.3 / 19.7 (median 30.3) | 0 / 0 / 0 | 32.5 / 30.3 / 19.7 | 0 / 0 / 0 | 6 x 0.32 ms |
| small-move | after | 33.6 / 18.9 / 19.6 (median 19.6) | 0 / 0 / 0 | 18.5 / 18.9 / 19.6 | 0 / 0 / 0 | 6 x 320 ms |
