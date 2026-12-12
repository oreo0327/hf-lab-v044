read_study_csv <- function(dir,name,required=TRUE){
  path <- file.path(dir,name)
  if (!file.exists(path)) {
    if (required) stop(paste("Missing export file:",name))
    return(NULL)
  }
  read.table(path,header=TRUE,sep=",",fileEncoding="UTF-8-BOM",check.names=FALSE,stringsAsFactors=FALSE,na.strings=c("NA",""))
}
write_study_csv <- function(x,dir,name) write.csv(x,file.path(dir,name),row.names=FALSE,na="NA",fileEncoding="UTF-8")
result_frame <- function(items,prototype) if(length(items)) do.call(rbind,items) else prototype
formal_outcomes <- c(AD_pctMVC="AD_ValidTrials",UT_pctMVC="UT_ValidTrials",SideAngle="Angle_ValidTrials",PickingTime="Time_ValidTrials")
validate_summary <- function(d,defs,policy){
  key <- match(d$Condition,defs$condition_id)
  ids <- paste0("P",seq_len(policy$participant_count))
  required <- c("ID","DesignVersion","ExperimentStage","Condition","Height","Tilt","QualityPolicyVersion",
                "MinimumValidTrials",names(formal_outcomes),unname(formal_outcomes),"AD_mean_uV","UT_mean_uV","ErrorCount","ErrorObservationCount")
  if (!all(required %in% names(d))) stop("Missing formal subject-condition fields.")
  if (nrow(d)) {
    if (anyNA(d[c("ID","DesignVersion","ExperimentStage","Condition","Height","Tilt","MinimumValidTrials","QualityPolicyVersion")]) ||
        anyNA(key) || any(!d$ID %in% ids) || any(d$DesignVersion!=policy$design_version | d$ExperimentStage!="formal") ||
        any(d$Height!=defs$height_cm[key] | d$Tilt!=defs$tilt_deg[key]) ||
        any(d$QualityPolicyVersion!=policy$policy_version | d$MinimumValidTrials!=policy$minimum_valid_trials) ||
        anyDuplicated(d[c("ID","Condition")])) stop("Invalid, duplicated or mixed formal-v2 records.")
    for (k in unique(c(unname(formal_outcomes),"ErrorObservationCount","Paired_ValidTrials"))) {
      if (!k %in% names(d) || any(is.na(d[[k]])|d[[k]]<0|d[[k]]>policy$planned_trials|d[[k]]!=floor(d[[k]])))
        stop(paste("Invalid trial count:",k))
    }
    for (k in names(formal_outcomes)) {
      if (any(is.finite(d[[k]]) & d[[formal_outcomes[[k]]]]<policy$minimum_valid_trials))
        stop(paste("Outcome below locked minimum:",k))
    }
  }
  d$ID <- factor(d$ID,levels=ids)
  d$Condition <- factor(d$Condition,levels=defs$condition_id)
  d$Height <- factor(d$Height,levels=sort(unique(defs$height_cm)))
  d$Tilt <- factor(d$Tilt,levels=sort(unique(defs$tilt_deg)))
  d
}
desc_metric <- function(d,k,ncol){
  a <- d[is.finite(d[[k]]),,drop=FALSE]
  result_frame(lapply(split(a,list(a$Height,a$Tilt),drop=TRUE),function(x){
    y <- x[[k]];n <- length(y)
    data.frame(metric=k,Height=as.character(x$Height[1]),Tilt=as.character(x$Tilt[1]),
               n_subjects=n,n_trials=sum(x[[ncol]]),mean=mean(y),sd=if(n>1) sd(y) else NA_real_,
               median=median(y),minimum=min(y),maximum=max(y))
  }),data.frame(metric=character(),Height=character(),Tilt=character(),n_subjects=integer(),n_trials=integer(),
                mean=numeric(),sd=numeric(),median=numeric(),minimum=numeric(),maximum=numeric()))
}
letters_tukey <- function(em, comparisons, alpha) {
  levels <- as.character(em$Height)
  labels <- setNames(rep("",length(levels)),levels)
  different <- setNames(comparisons$p.value<alpha,comparisons$contrast)
  groups <- unlist(lapply(seq_along(levels),function(n) combn(levels,n,simplify=FALSE)),recursive=FALSE)
  allowed <- Filter(function(g){
    if(length(g)<2L) return(TRUE)
    pairs <- combn(g,2,simplify=FALSE)
    all(vapply(pairs,function(x) !isTRUE(different[paste(x,collapse=" - ")]) &&
                 !isTRUE(different[paste(rev(x),collapse=" - ")]), logical(1)))
  },groups)
  # Report maximal groups sharing no rejected Tukey comparison.
  groups <- Filter(function(g) !any(vapply(allowed,function(h)length(h)>length(g)&&all(g%in%h),logical(1))),allowed)
  for (i in seq_along(groups)) labels[groups[[i]]] <- paste0(labels[groups[[i]]],letters[i])
  transform(em,tukey_group=unname(labels[as.character(Height)]))
}
practical <- function(data,metric,alpha){
  head <- levels(data$Height); tilt <- levels(data$Tilt)
  mat <- matrix(NA_real_,nrow=nlevels(data$ID),ncol=length(head)*length(tilt),dimnames=list(levels(data$ID),levels(data$Condition)))
  for (i in seq_len(nrow(data)))mat[as.character(data$ID[i]),as.character(data$Condition[i])] <- data[[metric]][i]
  height <- sapply(seq_along(head),function(j) rowMeans(mat[,c(2*j-1,2*j),drop=FALSE],na.rm=FALSE))
  compare <- function(name, baseline, later){
    pass <- is.finite(later)&is.finite(baseline); delta <- later[pass]-baseline[pass]; n <- length(delta)
    base <- if(n) mean(baseline[pass]) else NA_real_
    avg <- if(n) mean(delta) else NA_real_
    se <- if(n>1) sd(delta)/sqrt(n) else NA_real_
    radius <- if(n>1) qt(1-alpha/2,n-1)*se else NA_real_
    p <- if(is.finite(se)&&se>0&&n>=3) 2*pt(-abs(avg/se),n-1) else NA_real_
    data.frame(metric,comparison=name,mean_difference=avg,relative_change_percent=if(is.finite(base)&&base!=0) 100*avg/base else NA_real_,
               baseline_mean=base,confidence_interval_lower=avg-radius,confidence_interval_upper=avg+radius,
               valid_paired_participant_count=n,raw_p=p,comparison_method="paired participant differences; marginal height requires both tilts",
               relative_change_basis="mean paired difference / mean of paired baseline values",
               difference_unit=if(grepl("pctMVC",metric)) "percentage_points" else if(metric=="SideAngle") "deg" else "s")
  }
  result <- rbind(compare("A2 - A1",height[,1],height[,2]),compare("A3 - A2",height[,2],height[,3]),
    compare("A3 - A1",height[,1],height[,3]),compare("C2 - C1",mat[,1],mat[,2]),
    compare("C4 - C3",mat[,3],mat[,4]),compare("C6 - C5",mat[,5],mat[,6]))
  result$adjusted_p_value <- p.adjust(result$raw_p,"bonferroni",n=6L)
  result
}
pretty_factors <- function(x){
  for(k in intersect(c('Height','Tilt','contrast'),names(x))) x[[k]] <- gsub('\\bX(?=[0-9])','',as.character(x[[k]]),perl=TRUE)
  x
}
fit_metric <- function(d,k,out,alpha,minimum){
  available <- d[is.finite(d[[k]]),,drop=FALSE]
  complete <- names(which(table(available$ID)==nlevels(d$Condition)))
  excluded <- setdiff(levels(d$ID),complete)
  status <- function(reason) data.frame(metric=k,n_complete=length(complete),included_IDs=paste(complete,collapse="|"),
                                        excluded_IDs=paste(excluded,collapse="|"),status=reason)
  if(length(complete)<minimum)return(status("Too few participants with all six configurations for this outcome"))
  if(!requireNamespace("afex",quietly=TRUE)||!requireNamespace("emmeans",quietly=TRUE))return(status("Install afex and emmeans"))
  model_input <- droplevels(available[available$ID%in%complete,])
  if(length(unique(model_input[[k]]))<2L)return(status("No outcome variation"))
  tryCatch({
    m <- afex::aov_ez(id="ID",dv=k,data=model_input,within=c("Height","Tilt"),anova_table=list(correction="none",es="ges"))
    s <- summary(m$Anova,multivariate=FALSE)
    original <- as.data.frame(m$anova_table)
    corrected <- as.data.frame(stats::anova(m,correction="GG",es="ges"))
    raw <- original[["Pr(>F)"]]
    effects <- rownames(original)
    find <- function(matrix,col) vapply(effects,function(x) if(!is.null(matrix)&&x%in%rownames(matrix)) matrix[x,col] else NA_real_,numeric(1))
    w <- find(s$sphericity.tests,1)
    sph_p <- find(s$sphericity.tests,2)
    gg <- find(s$pval.adjustments,1)
    gg_p <- corrected[["Pr(>F)"]]
    apply_gg <- is.finite(sph_p)&sph_p<alpha
    selected_p <- ifelse(apply_gg,gg_p,raw)
    output <- data.frame(effect=effects,n_complete=length(complete),F=original$F,ges=original$ges,
      num_df_uncorrected=original[["num Df"]],den_df_uncorrected=original[["den Df"]],p_uncorrected=raw,
      mauchly_W=w,mauchly_p=sph_p,GG_epsilon=gg,p_GG=gg_p,df_num=ifelse(apply_gg,corrected[["num Df"]],original[["num Df"]]),
      df_den=ifelse(apply_gg,corrected[["den Df"]],original[["den Df"]]),p=selected_p,applied_correction=ifelse(apply_gg,"GG","none"))
    write_study_csv(output,out,paste0(k,"_anova.csv"))
    int <- selected_p[match("Height:Tilt",effects)]
    ht <- selected_p[match("Height",effects)]
    if(is.finite(int)&&int<alpha){
      h <- emmeans::emmeans(m,~Height|Tilt)
      t <- emmeans::emmeans(m,~Tilt|Height)
      keep <- function(x,name) write_study_csv(pretty_factors(as.data.frame(summary(pairs(x),by=NULL,adjust="bonferroni",infer=c(TRUE,TRUE)))),out,name)
      keep(h,paste0(k,"_height_by_tilt_bonferroni.csv"))
      keep(t,paste0(k,"_tilt_by_height_bonferroni.csv"))
      return(status("Interaction significant: Bonferroni simple comparisons"))
    }
    if(is.finite(int)&&is.finite(ht)&&ht<alpha){
      e <- emmeans::emmeans(m,~Height)
      tukey <- as.data.frame(summary(pairs(e),adjust="tukey",infer=c(TRUE,TRUE)))
      write_study_csv(pretty_factors(tukey),out,paste0(k,"_height_tukey.csv"))
      write_study_csv(pretty_factors(letters_tukey(as.data.frame(confint(e)),tukey,alpha)),out,paste0(k,"_height_letters.csv"))
      return(status("Height significant: Tukey after non-significant interaction"))
    }
    status("ANOVA fitted; no selected multiple comparisons")
  },error=function(e)status(paste("Model unavailable:",conditionMessage(e))))
}

association <- function(d,settings){
  slopes <- list();folds <- list();units <- list();notes <- character()
  if(is.null(d)||!nrow(d))return(list(person=NULL,folds=NULL,overview=NULL,notes="No quality-paired angle/EMG cycles"))
  required <- c("design_version","session_id","participant_id","condition_id","trial_id","attempt_id","cycle_id",
                "muscle","quality_pass","pctMVC","mean_uV","side_angle_deg","quality_policy_version")
  if(!all(required%in%names(d)))stop("Missing paired-data identity or quality fields.")
  if(anyNA(d[required])||any(d$design_version!=settings$design_version|d$quality_policy_version!=settings$policy_version|
      !tolower(d$quality_pass)%in%c("true","1")|!d$muscle%in%c("AD","UT")|!is.finite(d$pctMVC)|!is.finite(d$side_angle_deg))||
      anyDuplicated(d[c("participant_id","condition_id","trial_id","cycle_id","muscle")]))stop("Unqualified or duplicated paired cycles.")
  for(m in c("AD","UT")){
    x <- d[d$muscle==m,,drop=FALSE]
    count <- table(x$participant_id)
    enough <- names(count[count>=2])
    for(id in names(count)){
      y <- x[x$participant_id==id,]
      r <- if(nrow(y)>=3&&sd(y$side_angle_deg)>0&&sd(y$pctMVC)>0) cor(y$side_angle_deg,y$pctMVC) else NA_real_
      slopes[[length(slopes)+1]] <- data.frame(muscle=m,participant_id=id,n_cycles=nrow(y),r)
    }
    z <- x[x$participant_id%in%enough,]
    if(length(enough)>=3&&nrow(z)>length(enough)+2){
      model <- lm(pctMVC~factor(participant_id)+side_angle_deg,z)
      p <- summary(model)$coefficients
      t <- if("side_angle_deg"%in%rownames(p)) p["side_angle_deg","t value"] else NA_real_
      r <- if(is.finite(t)) t/sqrt(t^2+model$df.residual) else NA_real_
      units[[length(units)+1]] <- data.frame(muscle=m,participants=length(enough),n_cycles=nrow(z),within_participant_r=r,
        common_slope=if("side_angle_deg"%in%rownames(p)) p["side_angle_deg","Estimate"] else NA_real_,
        method="within-participant common slope with participant-specific intercepts, exploratory")
    }else notes <- c(notes,paste(m,"insufficient repeated data for within-participant correlation."))
    if(length(enough)<4){
      notes <- c(notes,paste(m,"LOSO needs at least four participants with repeated valid cycles."));next
    }
    for(id in enough){
      train <- z[z$participant_id!=id,];test <- z[z$participant_id==id,]
      stopifnot(!id%in%train$participant_id,all(test$participant_id==id))
      model <- if(sd(train$side_angle_deg)>0) lm(pctMVC~side_angle_deg,data=train) else NULL
      pred <- if(!is.null(model)) predict(model,newdata=test) else rep(NA_real_,nrow(test))
      folds[[length(folds)+1]] <- data.frame(muscle=m,held_out=id,training_IDs=paste(unique(train$participant_id),collapse="|"),
        n_training_participants=length(unique(train$participant_id)),n_test_cycles=nrow(test),
        MAE=if(all(is.finite(pred))) mean(abs(test$pctMVC-pred)) else NA_real_,baseline_MAE=mean(abs(test$pctMVC-mean(train$pctMVC))))
    }
  }
  list(person=do.call(rbind,slopes),folds=do.call(rbind,folds),overview=do.call(rbind,units),notes=notes)
}
run_formal <- function(args,code_dir){
  test_only <- "--test-fixture"%in%args
  args <- setdiff(args,"--test-fixture")
  if(!length(args)) stop("Usage: Rscript analysis.R <v0.4.8 export directory> [output directory].")
  origin <- if(dir.exists(args[1])) args[1] else dirname(args[1])
  name <- if(dir.exists(args[1])) "RStudio_formal_subject_condition.csv" else basename(args[1])
  out <- if(length(args)>1) args[2] else if(test_only) "R_test_only" else "R_formal_v048"
  if(dir.exists(out)&&length(list.files(out,all.files=TRUE,no..=TRUE))){
    candidate <- file.path(out,paste0('run-',format(Sys.time(),'%Y%m%d-%H%M%S')))
    i <- 0L
    repeat {out <- if(i==0L) candidate else paste0(candidate,'-',i);if(!dir.exists(out))break;i <- i+1L}
  }
  dir.create(out,recursive=TRUE,showWarnings=FALSE)
  policy <- read_study_csv(origin,"report_settings.csv")
  if(nrow(policy)!=1L||policy$study_id!="G02"||policy$app_version!="0.4.8"||policy$primary_time!="cycle_mean_duration_s"||
      anyNA(policy[c("design_version","alpha","minimum_complete_subjects","participant_count","planned_trials")]))
    stop("Unexpected or incomplete study settings.")
  defs <- read_study_csv(origin,"condition_definitions.csv")
  defs <- defs[defs$design_version==policy$design_version&defs$experiment_stage=="formal",]
  reference <- read_study_csv(file.path(code_dir,'docs'),'condition_definitions.csv')
  reference <- reference[reference$design_version==policy$design_version&reference$experiment_stage=='formal',]
  key <- match(reference$condition_id,defs$condition_id)
  if(anyNA(key)||!identical(as.numeric(reference$height_cm),as.numeric(defs$height_cm[key]))||
    !identical(as.numeric(reference$tilt_deg),as.numeric(defs$tilt_deg[key])))stop('Export condition definitions differ from the release configuration.')
  if(nrow(defs)!=6L||anyDuplicated(defs$condition_id)||length(unique(defs$height_cm))!=3L||
      length(unique(defs$tilt_deg))!=2L||any(table(defs$height_cm,defs$tilt_deg)!=1L))stop("Invalid factorial condition definitions.")
  d <- read_study_csv(origin,name)
  if(!test_only&&isTRUE(grepl('^simulation',policy$policy_version,ignore.case=TRUE)))stop('Simulation exports require --test-fixture.')
  if(nrow(d)&&(anyNA(policy[c("policy_version","minimum_valid_trials")])||policy$minimum_valid_trials<1||
      policy$minimum_valid_trials>policy$planned_trials))stop("Formal quality policy is missing or invalid.")
  d <- validate_summary(d,defs,policy)
  study_label <- if(test_only) "模擬驗收資料 · 不可列入研究結果" else "G02 formal-v2"
  progress <- expand.grid(ID=levels(d$ID),Condition=levels(d$Condition))
  data <- merge(progress,d,by=c("ID","Condition"),all.x=TRUE,sort=FALSE)
  data$study_label <- study_label
  write_study_csv(data,out,"participant_condition_values.csv")
  metrics <- c(formal_outcomes,AD_mean_uV="AD_ValidTrials",UT_mean_uV="UT_ValidTrials",ErrorCount="ErrorObservationCount")
  descriptive <- do.call(rbind,lapply(names(metrics),function(k)desc_metric(d,k,metrics[[k]])))
  write_study_csv(descriptive,out,"descriptives.csv")
  missing <- do.call(rbind,lapply(names(formal_outcomes),function(metric){
    field <- formal_outcomes[[metric]]
    z <- data[!is.finite(data[[metric]]),c("ID","Condition",field),drop=FALSE]
    names(z)[3] <- "valid_trials"
    z$metric <- rep(metric,nrow(z))
    z$reason <- ifelse(is.na(z$valid_trials),"no condition data",ifelse(z$valid_trials<policy$minimum_valid_trials,
      "below minimum valid trials","metric missing"))
    z
  }))
  write_study_csv(missing,out,"insufficient_cells.csv")
  stats <- do.call(rbind,lapply(names(formal_outcomes),function(k)fit_metric(d,k,out,policy$alpha,policy$minimum_complete_subjects)))
  write_study_csv(stats,out,"model_status.csv")
  contrasts <- do.call(rbind,lapply(names(formal_outcomes),function(k)practical(d,k,policy$alpha)))
  write_study_csv(contrasts,out,"layer_and_tilt_comparisons.csv")
  pairs <- read_study_csv(origin,"RStudio_paired_angle_emg.csv",FALSE)
  relation <- association(pairs,policy)
  if(!is.null(relation$person))write_study_csv(relation$person,out,"angle_emg_individual.csv")
  if(!is.null(relation$overview))write_study_csv(relation$overview,out,"angle_emg_repeated.csv")
  if(!is.null(relation$folds)){
    write_study_csv(relation$folds,out,"angle_emg_loso_folds.csv")
    valid <- relation$folds[is.finite(relation$folds$MAE),]
    if(nrow(valid)){
      comparison <- aggregate(cbind(MAE,baseline_MAE)~muscle,valid,mean)
      comparison$n_test_participants <- as.integer(table(valid$muscle)[comparison$muscle])
      write_study_csv(comparison,out,"angle_emg_loso_summary.csv")
    }
  }
  source(file.path(code_dir,"figures_formal.R"),encoding="UTF-8")
  plot_notes <- generate_figures(d,contrasts,pairs,origin,out,study_label)
  writeLines(enc2utf8(c(study_label,"Independent unit: participant. Per-outcome complete-case within-subject analysis.",
    "Errors are descriptive. Shared Tukey letters indicate no rejection at the specified alpha.",
    "Practical comparisons use paired participants and a separate six-comparison Bonferroni family per outcome. CIs are pointwise.",
    "Repeated association and LOSO are exploratory. MAE baseline uses the training mean and fold summaries weight participants equally.",
    relation$notes,plot_notes)),file.path(out,"analysis_scope.txt"),useBytes=TRUE)
  capture.output(sessionInfo(),file=file.path(out,"R-session.txt"))
  cat("Formal reports saved to",out,".",nrow(d),"available participant-condition rows.\n")
}
