args <- commandArgs(trailingOnly = TRUE)
if (!length(args)) stop("Rscript analysis_lite.R summary.csv [output_dir] [validated_summary.csv]")
out <- if (length(args) > 1) args[2] else "R_Lite"
dir.create(out, recursive = TRUE, showWarnings = FALSE)
ids <- paste0("P", 1:6)
conditions <- paste0("C", 1:6)
metrics <- c("AD_mean_uV", "UT_mean_uV", "AD_candidate_pctMVC", "UT_candidate_pctMVC",
             "side_mean_deg", "side_max_deg", "front_mean_deg", "front_max_deg", "trial_total_duration_s", "cycle_mean_duration_s", "duration_s",
             unlist(lapply(c("side", "front"), function(x) paste0(x, "_recording_", c("mean_deg", "max_deg", "valid_pct")))),
             unlist(lapply(c("AD", "UT"), function(x) paste0(x, "_", c("recording_raw_mean_uV", "recording_raw_mean_abs_uV",
              "recording_processed_mean_uV", "recording_candidate_pctMVC", "emg_candidate_mean_uV", "emg_candidate_pctMVC")))))
read_summary <- function(path, requested = NULL) {
  d <- read.table(path, header = TRUE, sep = ",", fileEncoding = "UTF-8-BOM", check.names = FALSE,
                  na.strings = c("NA", ""), stringsAsFactors = FALSE)
  required <- c("participant_id", "condition_id", "height_cm", "tilt_deg", "n_trials")
  if (!all(required %in% names(d))) stop("Missing participant-condition design columns.")
  scope <- if (grepl("_validated[.]csv$", path, ignore.case = TRUE)) "validated" else "all"
  if ("analysis_scope" %in% names(d) && nrow(d)) {
    supplied <- unique(d$analysis_scope)
    if (length(supplied) != 1 || !supplied %in% c("all", "validated")) stop("Invalid or mixed analysis scope.")
    scope <- supplied
  } else if (!is.null(requested)) scope <- requested
  if (!is.null(requested) && scope != requested) stop("Unexpected analysis scope for sensitivity input.")
  if (anyDuplicated(d[c("participant_id", "condition_id")])) stop("Duplicate participant-condition records.")
  if (any(!d$participant_id %in% ids | !d$condition_id %in% conditions |
          is.na(d$n_trials) | d$n_trials < 1 | d$n_trials > 5 | d$n_trials != as.integer(d$n_trials)))
    stop("Invalid research scope or number of trials.")
  condition <- match(d$condition_id, conditions)
  if (anyNA(d[c("height_cm", "tilt_deg")]) ||
      any(d$height_cm != c(75.5, 75.5, 86, 86, 96.8, 96.8)[condition] | d$tilt_deg != ((condition-1) %% 2)*30))
    stop("Height or tilt conflicts with the study design.")
  d$analysis_scope <- rep(scope, nrow(d))
  names(d)[match(required[1:4], names(d))] <- c("ID", "Condition", "Height", "Tilt")
  d$ID <- factor(d$ID, levels = ids)
  d$Condition <- factor(d$Condition, levels = conditions)
  d$Height <- factor(d$Height, levels = c(75.5, 86, 96.8))
  d$Tilt <- factor(d$Tilt, levels = c(0, 30))
  for (v in intersect(metrics, names(d))) {
    old <- d[[v]]
    d[[v]] <- suppressWarnings(as.numeric(old))
    if (any(!is.na(old) & !is.finite(d[[v]]))) stop(paste("Non-numeric outcome:", v))
    count <- paste0(v, "_n_trials")
    if (count %in% names(d)) {
      n <- suppressWarnings(as.numeric(d[[count]]))
      if (any(is.na(n) | n < 0 | n > d$n_trials | n != floor(n) | (n > 0) != is.finite(d[[v]])))
        stop(paste("Outcome and per-metric trial count conflict:", v))
    }
  }
  list(data=d, scope=scope)
}
write_data <- function(x, path) write.csv(x, path, row.names=FALSE, fileEncoding="UTF-8", na="NA")
analyze <- function(input, dest) {
  dir.create(dest, recursive=TRUE, showWarnings=FALSE)
  d <- input$data
  scope <- input$scope
  label <- if (scope == "validated") "Quality-validated trials" else "Exploratory: all analyzable trials"
  notes <- c(label, "Unit: subject by condition. No imputation. Each outcome has its own contributing trials.",
    "ROI, EMG amplitude-candidate and whole-recording metrics describe different time windows.",
    "trial_total_duration_s is the sum of two complete ROI cycles; cycle_mean_duration_s is their mean. Older CSV duration_s is a legacy mean, not a total.",
    "Historical candidate %MVC is exploratory in both scopes. Whole-recording validity ratios are quality diagnostics.",
    "Repeated ANOVA uses subjects with all six cells for that outcome (at least three and non-degenerate within-factor variation).",
    "When fewer than six participants have complete data, inference is conditional on that subset.",
    "Holm adjustment is across the simple comparisons within each contrast family.")
  write_data(d, file.path(dest, "subject_condition_checked.csv"))
  write_data(as.data.frame(with(d, table(ID,Condition))), file.path(dest, "coverage.csv"))
  outcomes <- intersect(metrics, names(d))
  desc <- data.frame(scope=character(), metric=character(), Height=character(), Tilt=character(),
                     n_subjects=integer(), n_trials=integer(), mean=numeric(), sd=numeric())
  status <- data.frame(scope=character(), metric=character(), n_cells=integer(), n_complete=integer(),
                       complete_IDs=character(), excluded_IDs=character(), status=character())
  effects <- data.frame(scope=character(), metric=character(), effect=character(),
                        n_complete=integer(), F_value=numeric(), p_value=numeric())
  make_plots <- requireNamespace("ggplot2",quietly=TRUE)
  modeling <- requireNamespace("afex",quietly=TRUE) && requireNamespace("emmeans",quietly=TRUE)
  if (!make_plots) notes <- c(notes,"Install ggplot2 to render interaction plots.")
  available <- outcomes[vapply(outcomes, function(v) any(is.finite(d[[v]])), logical(1))]
  if (length(available) && requireNamespace("psych",quietly=TRUE))
    capture.output(psych::describeBy(d[available], group=list(d$Height,d$Tilt)),file=file.path(dest,"describeBy.txt"))
  else if (length(available)) notes <- c(notes,"Install psych to reproduce describeBy(). Descriptives are in descriptives.csv.")
  for (v in outcomes) {
    use <- d[is.finite(d[[v]]),,drop=FALSE]
    count <- paste0(v,"_n_trials")
    if (nrow(use)) {
      cells <- split(use, list(use$Height,use$Tilt), drop=TRUE)
      for (x in cells) {
        n <- nrow(x)
        desc[nrow(desc)+1L,] <- list(scope,v,as.character(x$Height[1]),as.character(x$Tilt[1]),n,
          if (count %in% names(x)) sum(x[[count]]) else NA_integer_,mean(x[[v]]),if (n>1L) sd(x[[v]]) else NA_real_)
      }
      if (make_plots) {
        g <- ggplot2::ggplot(use,ggplot2::aes(x=Height,y=.data[[v]],colour=Tilt,group=Tilt)) +
          ggplot2::stat_summary(fun=mean,geom="line",na.rm=TRUE) +
          ggplot2::stat_summary(fun.data=ggplot2::mean_se,geom="errorbar",width=.08,na.rm=TRUE) +
          ggplot2::stat_summary(fun=mean,geom="point",na.rm=TRUE) + ggplot2::labs(y=v, subtitle=label)
        ggplot2::ggsave(file.path(dest,paste0(v,".png")),g,width=7,height=4,dpi=160)
      }
    }
    complete <- names(which(table(use$ID)==6L))
    included <- droplevels(use[use$ID %in% complete,c("ID","Height","Tilt",v),drop=FALSE])
    n <- length(complete)
    outcome <- if (!nrow(use)) "No usable values" else if (grepl("_valid_pct$",v)) "Quality diagnostic: descriptive only" else
      if (n<3L) "Fewer than three subjects have all six cells" else if (!modeling) "afex or emmeans unavailable" else "Eligible"
    if (outcome == "Eligible") {
      means <- ave(included[[v]], included$ID, FUN=mean)
      if (length(unique(signif(included[[v]]-means,10))) < 2L) outcome <- "No within-subject variation"
      else outcome <- tryCatch({
        fit <- afex::aov_ez(id="ID",dv=v,data=included,within=c("Height","Tilt"),anova_table=list(correction="GG",es="pes"))
        aov <- as.data.frame(fit$anova_table)
        if (!any(is.finite(aov[["Pr(>F)"]]))) stop("ANOVA has no finite p-values")
        prefix <- paste0(if (scope == "all" || grepl("candidate|recording",v)) "exploratory_" else "",v)
        write_data(data.frame(effect=rownames(aov),aov,check.names=FALSE),file.path(dest,paste0(prefix,"_anova_GG.csv")))
        effects <- rbind(effects,data.frame(scope=scope,metric=v,effect=rownames(aov),n_complete=n,F_value=aov$F,p_value=aov[["Pr(>F)"]]))
        capture.output(summary(fit$Anova,multivariate=FALSE),file=file.path(dest,paste0(prefix,"_sphericity.txt")))
        h <- pairs(emmeans::emmeans(fit,~Height|Tilt),adjust="holm")
        a <- pairs(emmeans::emmeans(fit,~Tilt|Height),adjust="holm")
        write_data(as.data.frame(summary(h,by=NULL,adjust="holm")),file.path(dest,paste0(prefix,"_height_holm.csv")))
        write_data(as.data.frame(summary(a,by=NULL,adjust="holm")),file.path(dest,paste0(prefix,"_tilt_holm.csv")))
        "ANOVA and Holm comparisons computed"
      },error=function(e) paste("Model or contrasts unavailable:",conditionMessage(e)))
    }
    status[nrow(status)+1L,] <- list(scope,v,nrow(use),n,paste(complete,collapse="|"),paste(setdiff(ids,complete),collapse="|"),outcome)
  }
  if (!nrow(d)) notes <- c(notes,"This scope contains no eligible subject-condition rows.")
  write_data(desc,file.path(dest,"descriptives.csv"))
  write_data(status,file.path(dest,"model_status.csv"))
  writeLines(notes,file.path(dest,"analysis_scope.txt"),useBytes=TRUE)
  cat(label, nrow(d), "subject-condition rows.\n")
  list(desc=desc,status=status,effects=effects)
}
if (length(args)>2) {
  a <- analyze(read_summary(args[1],"all"),file.path(out,"all"))
  b <- analyze(read_summary(args[3],"validated"),file.path(out,"validated"))
  compare <- function(x,y,keys) merge(x[setdiff(names(x),"scope")],y[setdiff(names(y),"scope")],by=keys,
                                       all=TRUE,suffixes=c("_all","_validated"))
  d <- compare(a$desc,b$desc,c("metric","Height","Tilt"))
  d$validated_minus_all <- d$mean_validated-d$mean_all
  write_data(d,file.path(out,"sensitivity_descriptives.csv"))
  m <- compare(a$status,b$status,"metric")
  m$same_complete_IDs <- with(m,ifelse(n_complete_all>0 & n_complete_validated>0,complete_IDs_all==complete_IDs_validated,NA))
  write_data(m,file.path(out,"sensitivity_model_coverage.csv"))
  write_data(compare(a$effects,b$effects,c("metric","effect")),file.path(out,"sensitivity_anova.csv"))
  writeLines("Sample composition can differ. Check sensitivity_model_coverage.csv before interpreting changes in estimates or inference.",
             file.path(out,"sensitivity_scope.txt"))
} else invisible(analyze(read_summary(args[1]),out))
