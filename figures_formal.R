read_plot_series <- function(dir){
  path <- file.path(dir,'synchronized_timeseries.csv')
  if(!file.exists(path))return(NULL)
  con <- file(path,'rt',encoding='UTF-8-BOM');on.exit(close(con))
  head <- readLines(con,n=1,warn=FALSE)
  if(!length(head))return(NULL)
  pieces <- list();i <- 1L;target <- NULL
  fields <- c('design_version','session_id','date','trial_id','device_role','mapped_time_ms','cycle_id','AD_processed_uV','UT_processed_uV','side_angle_deg')
  repeat {
    lines <- readLines(con,n=5000,warn=FALSE)
    if(!length(lines))break
    x <- read.table(text=c(head,lines),sep=',',header=TRUE,stringsAsFactors=FALSE,na.strings=c('NA',''),check.names=FALSE)
    if(!all(fields%in%names(x)))return(NULL)
    x <- x[x$design_version=='formal-v2',fields,drop=FALSE]
    if(!nrow(x))next
    if(is.null(target))target <- x[1,c('trial_id','session_id','date'),drop=FALSE]
    same <- x$trial_id==target$trial_id&x$session_id==target$session_id&x$date==target$date
    pieces[[i]] <- x[same,,drop=FALSE];i <- i+1L
    if(any(!same)&&i>1L)break
  }
  do.call(rbind,pieces)
}
generate_figures <- function(d,contrasts,paired,origin,out,study_label){
  if(!requireNamespace("ggplot2",quietly=TRUE))return("Install ggplot2 to generate report figures.")
  if(!nrow(d))return("No formal subject-condition observations. Figure templates are described in the SOP.")
  font <- switch(Sys.info()[["sysname"]],Windows="Microsoft JhengHei",Darwin="PingFang TC","Noto Sans CJK TC")
  blue <- "#233B68";rust <- "#A64B2E";paper <- "#FFFDF9"
  title <- c(AD_pctMVC="前三角肌（%MVC）",UT_pctMVC="上斜方肌（%MVC）",
    SideAngle="側面最大前舉投影角（°）",PickingTime="每次取放平均完成時間（秒）")
  theme <- ggplot2::theme_bw(base_family=font,base_size=13)+ggplot2::theme(
    plot.background=ggplot2::element_rect(fill=paper,colour=NA),panel.background=ggplot2::element_rect(fill=paper),
    panel.grid.minor=ggplot2::element_blank(),legend.position="top",
    plot.title=ggplot2::element_text(colour=blue,face="bold"),strip.background=ggplot2::element_rect(fill="#EDE5D9"))
  colour <- ggplot2::scale_colour_manual(values=c(blue,rust),name="傾角",labels=function(x)paste0(x,"°"))
  plot_notes <- character()
  save <- function(p,name,wide=8,high=5.3){
    p <- p+theme
    tryCatch({
      if(requireNamespace("ragg",quietly=TRUE))ggplot2::ggsave(file.path(out,paste0(name,".png")),plot=p,device=ragg::agg_png,
        width=wide,height=high,dpi=300,bg=paper)
      else ggplot2::ggsave(file.path(out,paste0(name,".png")),plot=p,device="png",type=if(capabilities("cairo"))"cairo" else getOption("bitmapType"),
        width=wide,height=high,dpi=300,bg=paper)
      if(requireNamespace("svglite",quietly=TRUE))ggplot2::ggsave(file.path(out,paste0(name,".svg")),plot=p,width=wide,height=high,bg=paper)
      else if(capabilities("cairo"))ggplot2::ggsave(file.path(out,paste0(name,".svg")),plot=p,device=grDevices::svg,width=wide,height=high,bg=paper)
      else plot_notes <<- c(plot_notes,paste(name,"SVG requires Cairo or svglite"))
    }, error=function(e){plot_notes <<- c(plot_notes,paste(name,conditionMessage(e)))})
  }
  good <- d
  for(k in names(title)){
    a <- good[is.finite(good[[k]]),]
    if(!nrow(a))next
    p <- ggplot2::ggplot(a,ggplot2::aes(Height,.data[[k]],colour=Tilt,group=Tilt))+
      ggplot2::stat_summary(fun=mean,geom="point",size=2.7,position=ggplot2::position_dodge(width=.14))+
      ggplot2::stat_summary(fun=mean,geom="line",linewidth=.65,position=ggplot2::position_dodge(width=.14))+
      ggplot2::stat_summary(fun.data=ggplot2::mean_se,geom="errorbar",width=.08,position=ggplot2::position_dodge(width=.14))+
      colour+ggplot2::labs(title=title[[k]],subtitle=study_label,x="料盒高度（cm）",y=title[[k]],caption="點為受測者平均；誤差線為標準誤（SE）。")
    save(p,paste0("interaction_",k))
    people <- ggplot2::ggplot(a,ggplot2::aes(Height,.data[[k]],colour=Tilt,group=Tilt))+
      ggplot2::geom_line(linewidth=.35)+ggplot2::geom_point(size=1.5)+ggplot2::facet_wrap(~ID)+colour+
      ggplot2::labs(title=paste("個別受測者",title[[k]]),subtitle=study_label,x="料盒高度（cm）",y=title[[k]])
    save(people,paste0("participant_",k))
    tukey <- read_study_csv(out,paste0(k,"_height_letters.csv"),FALSE)
    if(!is.null(tukey)&&nrow(tukey)){
      p <- ggplot2::ggplot(tukey,ggplot2::aes(factor(Height,levels=sort(unique(Height))),emmean))+
        ggplot2::geom_errorbar(ggplot2::aes(ymin=lower.CL,ymax=upper.CL),width=.08,colour=blue)+
        ggplot2::geom_point(colour=blue,size=2.6)+ggplot2::geom_text(ggplot2::aes(y=upper.CL,label=tukey_group),vjust=-.35)+
        ggplot2::scale_y_continuous(expand=ggplot2::expansion(mult=c(.05,.15)))+
        ggplot2::labs(title=paste(title[[k]],"高度 Tukey 分群"),subtitle=study_label,x="料盒高度（cm）",y=title[[k]],
          caption="誤差線為模型估計的 95% 信賴區間。相同字母表示差異未達顯著。")
      save(p,paste0("tukey_",k))
    }
  }
  for(mode in c("layer","tilt")){
    a <- contrasts[grepl(if(mode=="layer")"^A" else "^C",contrasts$comparison)&is.finite(contrasts$mean_difference),]
    if(!nrow(a))next
    a$indicator <- factor(unname(title[a$metric]),levels=unname(title))
    p <- ggplot2::ggplot(a,ggplot2::aes(comparison,mean_difference))+
      ggplot2::geom_hline(yintercept=0,linetype=2,colour="grey50")+
      ggplot2::geom_errorbar(ggplot2::aes(ymin=confidence_interval_lower,ymax=confidence_interval_upper),width=.1,colour=blue,na.rm=TRUE)+
      ggplot2::geom_point(colour=if(mode=="tilt")rust else blue,size=2.3)+ggplot2::facet_wrap(~indicator,scales="free_y")+
      ggplot2::labs(title=if(mode=="layer")"加高料架的實際差異" else "同高度的傾斜效果",subtitle=study_label,
        x="預先指定比較",y="配對平均差",caption="%MVC 的差以百分點顯示。誤差線為配對差的逐項 95% 信賴區間。")
    save(p,paste0("comparison_",mode))
  }
  nFields <- c("AD_ValidTrials","UT_ValidTrials","Angle_ValidTrials","Time_ValidTrials","Paired_ValidTrials")
  nFields <- intersect(nFields,names(d))
  q <- do.call(rbind,lapply(nFields,function(v)data.frame(ID=d$ID,Condition=d$Condition,metric=v,n=d[[v]],minimum=d$MinimumValidTrials)))
  if(!is.null(q)&&nrow(q)){
    q$metric <- factor(q$metric,levels=nFields,labels=c(AD_ValidTrials="前三角肌",UT_ValidTrials="上斜方肌",Angle_ValidTrials="側面角",Time_ValidTrials="取放時間",Paired_ValidTrials="共同配對")[nFields])
    save(ggplot2::ggplot(q,ggplot2::aes(Condition,ID,fill=n))+
      ggplot2::geom_tile(colour=paper)+ggplot2::geom_text(ggplot2::aes(label=n),colour="black",size=3.2)+
      ggplot2::scale_fill_gradient(low="#E8F1FB",high="#648FBE",name="有效試次")+ggplot2::facet_wrap(~metric,nrow=2)+
      ggplot2::labs(title="各指標有效試次",subtitle=study_label,x="配置",y="受測者",
        caption=paste("未達最低門檻的資料見 insufficient_cells.csv。最低有效試次",paste(unique(q$minimum),collapse=", "))),"quality_counts",9.3,6)
  }
  if(!is.null(paired)&&nrow(paired)){
    save(ggplot2::ggplot(paired,ggplot2::aes(side_angle_deg,pctMVC,shape=participant_id))+
      ggplot2::geom_point(alpha=.55,colour=blue)+ggplot2::facet_wrap(~muscle,scales="free_y")+
      ggplot2::labs(title="側面投影角與相對肌電振幅",subtitle=study_label,
        x="側面最大前舉投影角（°）",y="相對肌電振幅（%MVC）",shape="受測者",caption="每點為在相同嘗試及相同取放配對的資料。"),"paired_angle_emg")
  }
  station <- read_study_csv(origin,"participant_setup.csv",FALSE)
  if(!is.null(station)&&nrow(station)){
    station <- unique(station[station$design_version=="formal-v2",c("participant_id","seat_height_cm","elbow_height_cm","acromion_height_cm")])
    if(nrow(station)){
      st <- do.call(rbind,lapply(c("seat_height_cm","elbow_height_cm","acromion_height_cm"),function(k)data.frame(ID=station$participant_id,
        metric=switch(k,seat_height_cm="座高",elbow_height_cm="坐姿肘高","肩峰高"),cm=station[[k]])))
      if("height_relative_shoulder_cm"%in%names(d))st <- rbind(st,data.frame(ID=d$ID,
        metric=paste("相對肩峰",d$Condition),cm=d$height_relative_shoulder_cm))
      save(ggplot2::ggplot(st,ggplot2::aes(ID,cm))+ggplot2::geom_hline(yintercept=0,colour="grey70",linetype=2)+
        ggplot2::geom_point(colour=blue)+ggplot2::facet_wrap(~metric,scales="free_y",ncol=3)+
        ggplot2::labs(title="個人化工作站與相對高度",subtitle=study_label,x="受測者",y="高度（cm）"),"workstation",9,7)
    }
  }
  trial <- read_plot_series(origin)
  if(!is.null(trial)&&nrow(trial)){
    actual <- trial$design_version=="formal-v2"
    trial <- trial[actual,,drop=FALSE]
    ids <- intersect(unique(trial$trial_id[trial$device_role=="side"]),unique(trial$trial_id[trial$device_role=="emg"]))
    if(length(ids)){
      key <- ids[1];take <- trial[trial$trial_id==key,]
      keep <- take$session_id[1];day <- take$date[1]
      take <- take[take$session_id==keep&take$date==day,,drop=FALSE]
      start <- min(take$mapped_time_ms)
      take$seconds <- (take$mapped_time_ms-start)/1000
      panels <- c(AD_processed_uV="AD 振幅（µV）",UT_processed_uV="UT 振幅（µV）",side_angle_deg="側面投影角（°）")
      points <- do.call(rbind,lapply(names(panels),function(k){
        a <- take[is.finite(take[[k]]),]
        data.frame(x=a$seconds,y=a[[k]],metric=rep(panels[[k]],nrow(a)))
      }))
      events <- read_study_csv(origin,"sync_events.csv",FALSE)
      if(!is.null(events))events <- events[events$trial_id==key&events$session_id==keep&events$date==day,]
      ranges <- aggregate(seconds~cycle_id,take[!is.na(take$cycle_id),],range)
      bands <- data.frame(x0=ranges$seconds[,1],x1=ranges$seconds[,2])
      p <- ggplot2::ggplot(points,ggplot2::aes(x,y))+
        ggplot2::geom_rect(data=bands,ggplot2::aes(xmin=x0,xmax=x1,ymin=-Inf,ymax=Inf),inherit.aes=FALSE,fill="#DDE9F6",alpha=.65)+
        ggplot2::geom_line(colour=blue,linewidth=.36)+ggplot2::facet_wrap(~metric,ncol=1,scales="free_y")+
        ggplot2::labs(title=paste("同步時間序列",key),subtitle=study_label,x="EMG 共同時間（相對首事件，秒）",y=NULL,
          caption="底色為取放區間；虛線為前、中、後同步事件。保留各設備實測取樣點。")
      if(!is.null(events)&&nrow(events))p <- p+ggplot2::geom_vline(xintercept=(events$mapped_time_ms-start)/1000,colour=rust,linetype=2)
      save(p,"synchronized_trial",9,7)
    }
  }else plot_notes <- c(plot_notes,"No qualifying synchronized series; independent signals remain in their original time bases.")
  plot_notes
}
