# Usage: Rscript analysis_lite.R <v0.4.8 export directory> [output directory]
if (.Platform$OS.type=="windows" && !l10n_info()[["UTF-8"]]) invisible(suppressWarnings(Sys.setlocale("LC_CTYPE",".UTF-8")))
args <- commandArgs(trailingOnly=TRUE)
cmd <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value=TRUE))
code_dir <- if (length(cmd)) dirname(cmd[1]) else getwd()
if (length(args) && args[1]=="--legacy") {
  result <- system2(file.path(R.home("bin"),"Rscript"), shQuote(c(file.path(code_dir,"analysis_lite_legacy.R"),args[-1])))
  quit(status=result)
}
source(file.path(code_dir,"analysis_formal.R"),encoding="UTF-8")
run_formal(args,code_dir)
