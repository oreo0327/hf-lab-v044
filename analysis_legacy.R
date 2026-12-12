# Usage: Rscript analysis.R 05_Analysis/all_trials.csv [output-dir]
# Simulation: Rscript analysis.R --simulate complete [output-dir]
# Simulation with missing planned trials: --simulate missing
args <- commandArgs(trailingOnly = TRUE)
if (!length(args)) stop("Provide all_trials.csv or --simulate complete/missing.")
demo <- identical(args[1], "--simulate")
out <- if (demo) if (length(args) >= 3) args[3] else "R_simulated" else if (length(args) >= 2) args[2] else "R_results"
dir.create(out, recursive = TRUE, showWarnings = FALSE)
put <- function(data, name) write.csv(data, file.path(out, paste0(name, ".csv")), row.names = FALSE, na = "NA", fileEncoding = "UTF-8")
mark <- function(s) write(s, file.path(out, "analysis_log.txt"), append = TRUE)
write(if (demo) "SIMULATED ONLY. NOT RESEARCH RESULTS." else "HF Lab: formal-mode analysis", file.path(out, "analysis_log.txt"))
set.seed(43)
flag <- function(x) !is.na(x) & tolower(as.character(x)) == "true"
metrics <- c("AD_mean_uV","UT_mean_uV","AD_pctMVC","UT_pctMVC","side_mean_deg","side_peak_deg","front_mean_deg","front_peak_deg")
expected <- expand.grid(subject = paste0("P", 1:6), condition = paste0("C", 1:6), trial = 1:5, stringsAsFactors = FALSE)
if (demo) {
  d <- expected
  d$attempt <- 1L
  d$date <- "2026-11-28"
  d$session <- paste0("S-", d$subject)
  d$trial_id <- apply(d[c("subject","condition","trial")],1,paste,collapse = "/")
  d$measurement_mode <- "formal"
  d$formal_eligible <- TRUE
  d$review_required <- FALSE
  d$ch1_muscle <- rep(c("AD","UT"), length.out=nrow(d))
  d$ch2_muscle <- ifelse(d$ch1_muscle=="AD","UT","AD")
  s <- as.integer(sub("P","",d$subject,fixed=TRUE))
  h <- ceiling(as.integer(sub("C","",d$condition,fixed=TRUE))/2)
  tilt <- 1-as.integer(sub("C","",d$condition,fixed=TRUE))%%2
  for (j in seq_along(metrics)) d[[metrics[j]]] <- 8+2*j+s*.7+h*(1+j/20)+tilt*0.6+h*tilt*.55+rnorm(nrow(d),0,1+j/12)
  d$side_peak_deg <- d$side_mean_deg+7+abs(rnorm(nrow(d)))
  d$front_peak_deg <- d$front_mean_deg+7+abs(rnorm(nrow(d)))
  for (v in 1:2) {
    first <- d[[paste0("ch",v,"_muscle")]]=="AD"
    d[[paste0("ch",v,"_processed")]] <- ifelse(first,d$AD_mean_uV,d$UT_mean_uV)
    d[[paste0("ch",v,"_pctMVC")]] <- ifelse(first,d$AD_pctMVC,d$UT_pctMVC)
  }
  if (length(args)>=2 && args[2]=="missing") d <- d[-c(2,31,32,110),]
  d$test_fixture <- "SIMULATED_ONLY"
  put(d,"simulation_input")
} else {
  d <- read.csv(args[1], fileEncoding = "UTF-8-BOM", na.strings=c("NA",""), stringsAsFactors=FALSE)
}
required <- c("trial_id","subject","condition","trial","attempt","date","session","measurement_mode","formal_eligible","review_required",
  "ch1_muscle","ch2_muscle","ch1_processed","ch2_processed","ch1_pctMVC","ch2_pctMVC",metrics)
if (!all(required %in% names(d))) stop("Missing required trial columns.")
if (any(is.na(d$measurement_mode) | d$measurement_mode!="formal")) stop("Non-formal or unidentified records cannot be analyzed.")
if ("study_id" %in% names(d) && length(unique(na.omit(d$study_id)))>1) stop("Select a single study before running formal analysis.")
if (anyDuplicated(d$trial_id) || any(is.na(d$trial_id))) stop("Duplicate or missing trial identity.")
if (any(!d$subject %in% expected$subject | !d$condition %in% expected$condition | !d$trial %in% 1:5 |
        !d$attempt %in% 1:99)) stop("Invalid planned trial identity.")
if ("test_fixture" %in% names(d) && !demo) mark("Input identifies a synthetic dataset. Do not read it as research results.")
good <- flag(d$formal_eligible) & !flag(d$review_required)
if ("revoked" %in% names(d)) good <- good & !flag(d$revoked)
use <- d[good,,drop=FALSE]
groupkey <- function(x) paste(x$subject,x$condition,x$trial,sep="/")
if ("selected" %in% names(use)) {
  use <- use[flag(use$selected),,drop=FALSE]
  if (anyDuplicated(groupkey(use))) stop("More than one selected attempt for a planned trial.")
} else {
  use <- use[order(use$date,use$attempt,use$trial_id),,drop=FALSE]
  use <- use[!duplicated(groupkey(use)),,drop=FALSE]
}
if (any(!use$ch1_muscle %in% c("AD","UT") | !use$ch2_muscle %in% c("AD","UT") | use$ch1_muscle==use$ch2_muscle))
  stop("Inconsistent channel mapping.")
for (muscle in c("AD","UT")) for (map in list(c("_mean_uV","_processed"),c("_pctMVC","_pctMVC"))) {
  original <- ifelse(use$ch1_muscle==muscle,use[[paste0("ch1",map[2])]],use[[paste0("ch2",map[2])]])
  exported <- use[[paste0(muscle,map[1])]]
  if (length(exported) && !isTRUE(all.equal(as.numeric(original),as.numeric(exported)))) stop("Muscle values do not agree with recorded channel mapping.")
}
put(use,"selected_trials")
missing <- expected[!groupkey(expected) %in% groupkey(use),]
put(missing,"missing_planned_trials")
excluded <- d[!d$trial_id %in% use$trial_id,,drop=FALSE]
excluded$exclusion <- ifelse(!flag(excluded$formal_eligible)|flag(excluded$review_required),"quality_or_missing_evidence","unselected_or_revoked_attempt")
put(excluded,"excluded_trials")
put(missing,"retest_or_recover")
cohort <- expand.grid(subject=unique(expected$subject),condition=unique(expected$condition),stringsAsFactors=FALSE)
cohort$valid_trials <- vapply(seq_len(nrow(cohort)),function(i) sum(use$subject==cohort$subject[i]&use$condition==cohort$condition[i]),integer(1))
cohort$complete <- cohort$valid_trials==5L
put(cohort,"condition_completeness")
coverage <- do.call(rbind,lapply(metrics,function(v){
  n <- vapply(seq_len(nrow(cohort)),function(i) sum(is.finite(use[[v]][use$subject==cohort$subject[i]&use$condition==cohort$condition[i]])),integer(1))
  data.frame(subject=cohort$subject,condition=cohort$condition,metric=v,valid_trials=n,complete=n==5)
}))
put(coverage,"metric_completeness")
samples <- aggregate(complete~subject+metric,coverage,sum)
put(samples[which(samples$complete<6),],"excluded_participants_by_metric")
effective <- vapply(metrics,function(v) sum(samples$metric==v&samples$complete==6),integer(1))
put(data.frame(metric=metrics,complete_participants=unname(effective)),"effective_participants")
mark(paste(nrow(use), "of 180 planned trials selected;",nrow(missing),"missing; no imputation."))
if (!nrow(use)) quit(status=0)
cNo <- function(x) as.integer(sub("C","",x,fixed=TRUE))
design <- expand.grid(subject=unique(expected$subject),condition=unique(expected$condition),stringsAsFactors=FALSE)
design$height <- factor(c(75.5,86,96.8)[ceiling(cNo(design$condition)/2)],levels=c(75.5,86,96.8))
design$tilt <- factor(ifelse(cNo(design$condition)%%2,0,30),levels=c(0,30))
design$observed <- vapply(seq_len(nrow(design)),function(i) sum(use$subject==design$subject[i]&use$condition==design$condition[i]),integer(1))
# Each eligible trial already summarizes its two cycles. Per-condition means weight the five planned trials equally.
# A cycle peak is the maximum within the cycle, and the trial peak is the larger of its two cycle peaks.
# The per-condition peak outcome is the mean of five trial-level peaks, not a peak over all ten cycles.
for (v in metrics) {
  design[[paste0(v,"_n")]] <- vapply(seq_len(nrow(design)),function(i){
    x <- use[[v]][use$subject==design$subject[i]&use$condition==design$condition[i]];sum(is.finite(x))
  },integer(1))
  design[[v]] <- vapply(seq_len(nrow(design)),function(i){
    x <- use[[v]][use$subject==design$subject[i]&use$condition==design$condition[i]]
    if (length(x)==5 && all(is.finite(x))) mean(x) else NA_real_
  },numeric(1))
}
put(design,"participant_conditions")
desc <- do.call(rbind,lapply(metrics,function(v) do.call(rbind,lapply(split(design,design$condition),function(g){
  x <- g[[v]][is.finite(g[[v]])]; n<-length(x); m<-if(n) mean(x) else NA_real_; sd<-if(n>1) stats::sd(x) else NA_real_
  hw<-if(n>1) stats::qt(.975,n-1)*sd/sqrt(n) else NA_real_
  data.frame(metric=v,condition=g$condition[1],height=g$height[1],tilt=g$tilt[1],participants=n,mean=m,sd=sd,ci95_low=m-hw,ci95_high=m+hw)
}))))
put(desc,"descriptive_statistics")
required_packages <- c("afex","emmeans","ggplot2","nlme")
available <- vapply(required_packages,requireNamespace,quietly=TRUE,FUN.VALUE=logical(1))
if (any(!available)) mark(paste("Packages not available:",paste(required_packages[!available],collapse=", "),"; corresponding analyses skipped."))
anova_rows <- list(); computation <- list(); contrasts <- list()
for (v in metrics) {
  tmp <- design
  tmp$value <- tmp[[v]]
  full <- names(which(tapply(is.finite(tmp$value),tmp$subject,sum)==6))
  balanced <- droplevels(transform(tmp[tmp$subject %in% full,],subject=factor(subject)))
  mark(paste(v,":",length(full),"complete participants with all six conditions for repeated-measures ANOVA."))
  if (available["ggplot2"]) {
    label <- if (demo) paste("SIMULATED:",v) else v
    individual <- ggplot2::ggplot(tmp,ggplot2::aes(x=height,y=value,group=tilt,color=tilt))+
      ggplot2::geom_line(na.rm=TRUE)+ggplot2::geom_point(na.rm=TRUE)+ggplot2::facet_wrap(~subject)+
      ggplot2::labs(title=label,x="Height (cm)",y=v,color="Tilt (deg)")+ggplot2::theme_minimal()
    ggplot2::ggsave(file.path(out,paste0(v,"_individual.png")),individual,width=8,height=5)
    g<-desc[desc$metric==v,]
    interaction<-ggplot2::ggplot(g,ggplot2::aes(height,mean,group=tilt,color=tilt))+
      ggplot2::geom_line(na.rm=TRUE)+ggplot2::geom_point(na.rm=TRUE)+
      ggplot2::geom_errorbar(ggplot2::aes(ymin=ci95_low,ymax=ci95_high),width=.12,na.rm=TRUE)+
      ggplot2::labs(title=label,x="Height (cm)",y=v,color="Tilt (deg)",subtitle="95% t intervals across participant condition means")+
      ggplot2::theme_minimal()
    ggplot2::ggsave(file.path(out,paste0(v,"_interaction.png")),interaction,width=6,height=4)
  }
  if (length(full)<3 || !available["afex"]) next
  tryCatch({
    fit<-afex::aov_ez("subject","value",balanced,within=c("height","tilt"),anova_table=list(correction="GG",es="ges"))
    a<-as.data.frame(stats::anova(fit,correction="GG",es="ges"))
    anova_rows[[v]]<-cbind(metric=v,participants=length(full),term=rownames(a),a,row.names=NULL)
    check_text <- capture.output(print(summary(fit$Anova,multivariate=FALSE)))
    writeLines(check_text,file.path(out,paste0(v,"_sphericity.txt")))
    if (available["emmeans"]) {
      em<-emmeans::emmeans(fit,~height*tilt)
      contrasts[[v]]<-cbind(metric=v,as.data.frame(summary(emmeans::contrast(em,"pairwise",adjust="holm"),infer=c(FALSE,TRUE))))
      put(as.data.frame(confint(em,level=.95)),paste0(v,"_estimated_means_ci"))
    }
    residual <- as.numeric(residuals(stats::lm(value~subject+height*tilt,data=balanced)))
    sh <- if (length(residual)>3 && length(unique(residual))>2) stats::shapiro.test(residual)$p.value else NA_real_
    computation[[v]]<-data.frame(metric=v,participants=length(full),residual_shapiro_p=sh,test_notes="Residual diagnostics descriptive at small n; see QQ and sphericity outputs. GG correction applied.")
    grDevices::png(file.path(out,paste0(v,"_qq.png")),width=660,height=510)
    stats::qqnorm(residual,main=paste(if(demo)"SIMULATED" else "",v,"residual Q-Q"));stats::qqline(residual);grDevices::dev.off()
  },error=function(e)mark(paste(v,conditionMessage(e))))
}
if (length(anova_rows)){
  combined<-do.call(rbind,anova_rows)
  pcol<-grep("^Pr",names(combined),value=TRUE)[1]
  if (!is.na(pcol)) combined$p_holm_across_tests <- stats::p.adjust(combined[[pcol]],"holm")
  put(combined,"repeated_measures_gg_anova")
}
if(length(computation))put(do.call(rbind,computation),"assumption_diagnostics")
if(length(contrasts))put(do.call(rbind,contrasts),"posthoc_holm_within_outcome")
# Observed trial association: random participant intercept and within-participant-centered projected angle.
# Unlike the balanced ANOVA, valid partial cells can contribute without imputation.
if (available["nlme"]) {
  use$height <- factor(ceiling(cNo(use$condition)/2));use$tilt <- factor(cNo(use$condition)%%2)
  associations <- list()
  for (outcome in c("AD_pctMVC","UT_pctMVC")) for (angle in c("side_mean_deg","front_mean_deg")) {
    q<-use[is.finite(use[[outcome]])&is.finite(use[[angle]]),]
    if(nrow(q)<12||length(unique(q$subject))<3) next
    q$value<-q[[outcome]]
    q$between<-ave(q[[angle]],q$subject,FUN=mean)
    q$within<-q[[angle]]-q$between
    id<-paste(outcome,angle,sep="_")
    tryCatch({
      m<-nlme::lme(value~within+between+height+tilt,random=~1|subject,data=q,method="REML")
      tt<-summary(m)$tTable["within",]
      ci<-nlme::intervals(m,which="fixed")$fixed["within",]
      associations[[id]]<-data.frame(outcome,angle,participants=length(unique(q$subject)),n=nrow(q),
        slope=unname(tt["Value"]),ci95_low=unname(ci["lower"]),ci95_high=unname(ci["upper"]),p=unname(tt["p-value"]))
    },error=function(e)mark(paste(id,conditionMessage(e))))
  }
  if(length(associations)){
    assoc<-do.call(rbind,associations);assoc$p_holm<-stats::p.adjust(assoc$p,"holm");put(assoc,"within_participant_associations")
  }
}
mark("Session details:")
write(capture.output(sessionInfo()),file.path(out,"analysis_log.txt"),append=TRUE)
cat(nrow(use),"selected trials;",nrow(missing),"missing. Output:",out,"\n")

